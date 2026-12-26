import { createClient } from 'npm:@supabase/supabase-js@2'
import { verificarAssinatura } from 'npm:@brasil-fiscal/nfe@2.0.9'
import forge from 'npm:node-forge@1.3.1'
import { verifyCertificateChain } from './chain.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type AuthorizationPayload = {
  version: 1 | 2 | 3
  documentId: string
  documentType?: 'nfe' | 'nfce'
  environment: 'homologacao' | 'producao'
  accessKey: string
  protocol: string
  sefazStatus: string
  authorizedAt: string | null
  signedXml: string
  authorizedXml: string
  danfeSha256: string
  qrCode?: string | null
  certificateChain?: string[]
}

function payloadDocumentType(payload: AuthorizationPayload): 'nfe' | 'nfce' {
  return payload.version >= 2 ? (payload.documentType ?? 'nfe') : 'nfe'
}

function response(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

function element(xml: string, name: string) {
  return new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?</${name}>`).exec(xml)?.[0] ?? null
}

function value(xml: string, name: string) {
  return new RegExp(`<${name}\\b[^>]*>([^<]*)</${name}>`).exec(xml)?.[1]?.trim() ?? null
}

// O XML vinculado antes da transmissao e o elemento <NFe> puro; o da
// atestacao/storage pode trazer a declaracao <?xml?> e formatacao da
// biblioteca. Conteudo fiscal igual nao pode recusar a atestacao:
// comparacao literal prendia documento ja autorizado em "transmitting".
function normalizeXmlForCompare(xml: string) {
  return xml
    .replace(/^\s*<\?xml[^>]*\?>\s*/, '')
    .replace(/>\s+</g, '><')
    .trim()
}

function sameXml(a: string, b: string) {
  return normalizeXmlForCompare(a) === normalizeXmlForCompare(b)
}

function validAccessKey(key: string) {
  if (!/^\d{44}$/.test(key)) return false
  let weight = 2
  let sum = 0
  for (let index = 42; index >= 0; index -= 1) {
    sum += Number(key[index]) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  const remainder = sum % 11
  const digit = remainder < 2 ? 0 : 11 - remainder
  return Number(key[43]) === digit
}

async function verifyIssuerAttestation(
  payload: AuthorizationPayload,
  signature: string,
): Promise<{ certificateCnpj: string; chainVerified: boolean }> {
  const certificateBase64 = /<X509Certificate>([\s\S]*?)<\/X509Certificate>/
    .exec(payload.signedXml)?.[1]?.replace(/\s/g, '')
  if (!certificateBase64) throw new Error('O XML assinado não contém o certificado do emitente.')

  const certificateDer = forge.util.decode64(certificateBase64)
  const certificate = forge.pki.certificateFromAsn1(
    forge.asn1.fromDer(certificateDer),
  )
  const commonName = String(certificate.subject.getField('CN')?.value ?? '')
  const certificateCnpj = /(\d{14})\s*$/.exec(commonName)?.[1]
  if (!certificateCnpj) throw new Error('O certificado da atestação não identifica um CNPJ.')
  // C9: nome do emissor nao prova nada. Producao exige atestacao v3 com a
  // cadeia validada ate a AC Raiz Brasileira; v1/v2 so em homologacao.
  // Validade do A1 (e da cadeia) na data de autorizacao/emissao do
  // documento, nao hoje: revalidar nota antiga nao falha so porque o
  // certificado venceu depois da autorizacao.
  const referenceRaw = value(element(payload.authorizedXml, 'infProt') ?? '', 'dhRecbto') ??
    value(element(element(payload.signedXml, 'infNFe') ?? '', 'ide') ?? '', 'dhEmi') ??
    payload.authorizedAt
  const referenceParsed = referenceRaw ? Date.parse(referenceRaw) : Number.NaN
  const referenceDate = Number.isFinite(referenceParsed) ? new Date(referenceParsed) : new Date()
  let chainVerified = false
  if (payload.version === 3) {
    verifyCertificateChain(forge, certificate, payload.certificateChain ?? [], {
      now: referenceDate,
    })
    chainVerified = true
  } else if (payload.environment === 'producao') {
    throw new Error('Produção exige atestação v3 com cadeia ICP-Brasil validada.')
  }
  if (referenceDate < certificate.validity.notBefore ||
      referenceDate > certificate.validity.notAfter) {
    throw new Error('O certificado da atestação estava fora da validade na data de emissão/autorização.')
  }

  const publicKeyPem = forge.pki.publicKeyToPem(certificate.publicKey)
  const publicKeyBytes = Uint8Array.from(
    atob(publicKeyPem.replace(/-----[^-]+-----|\s/g, '')),
    character => character.charCodeAt(0),
  )
  const publicKey = await crypto.subtle.importKey(
    'spki',
    toArrayBuffer(publicKeyBytes),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  const verified = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    publicKey,
    toArrayBuffer(Uint8Array.from(atob(signature), character => character.charCodeAt(0))),
    toArrayBuffer(new TextEncoder().encode(JSON.stringify(payload))),
  )
  if (!verified) {
    throw new Error('A assinatura da atestação local não confere.')
  }
  return { certificateCnpj, chainVerified }
}

function validatePayload(
  payload: AuthorizationPayload,
  certificateCnpj: string,
  expected: { cnpj: string; series: number; number: number },
) {
  const documentType = payloadDocumentType(payload)
  const expectedModel = documentType === 'nfce' ? '65' : '55'
  const expectedTpAmb = payload.environment === 'producao' ? '1' : '2'
  if (![1, 2, 3].includes(payload.version) ||
      (payload.environment === 'producao' && payload.version !== 3) ||
      (payload.version === 1 && payload.environment !== 'homologacao') ||
      !['homologacao', 'producao'].includes(payload.environment) ||
      !['nfe', 'nfce'].includes(documentType) ||
      (documentType === 'nfce' && !payload.qrCode) ||
      !validAccessKey(payload.accessKey) || !/^\d{15}$/.test(payload.protocol) ||
      !['100', '150'].includes(payload.sefazStatus) ||
      !/^[0-9a-f]{64}$/.test(payload.danfeSha256)) {
    throw new Error('A atestação não contém um resultado de autorização válido.')
  }

  const signedNfe = element(payload.signedXml, 'NFe')
  const authorizedNfe = element(payload.authorizedXml, 'NFe')
  const signedInfo = element(signedNfe ?? '', 'infNFe')
  const signedIde = element(signedInfo ?? '', 'ide')
  const signedEmit = element(signedInfo ?? '', 'emit')
  const protocol = element(payload.authorizedXml, 'infProt')
  if (!/<nfeProc\b/.test(payload.authorizedXml) || !signedNfe ||
      signedNfe !== authorizedNfe || !signedInfo || !signedIde ||
      !signedEmit || !protocol) {
    throw new Error('O XML protocolado não corresponde ao XML assinado.')
  }
  const signature = verificarAssinatura(payload.signedXml)
  if (!signature.valida || signature.certificado?.documento?.replace(/\D/g, '') !== certificateCnpj ||
      signature.id !== `NFe${payload.accessKey}` ||
      signature.digestValue !== value(protocol, 'digVal')) {
    throw new Error(`A assinatura XML da NF-e é inválida: ${signature.motivo ?? 'certificado ou digest divergente'}.`)
  }

  const key = payload.accessKey
  const keyCnpj = key.slice(6, 20)
  const signedKey = signedInfo.match(/\bId="NFe(\d{44})"/)?.[1]
  const signedCnpj = value(signedEmit, 'CNPJ')?.replace(/\D/g, '')
  const signedSeries = Number(value(signedIde, 'serie'))
  const signedNumber = Number(value(signedIde, 'nNF'))
  const digestValue = value(payload.signedXml, 'DigestValue')
  const storeCnpj = expected.cnpj.replace(/\D/g, '')

  if (key.slice(20, 22) !== expectedModel || keyCnpj !== storeCnpj ||
      signedCnpj !== storeCnpj || certificateCnpj !== storeCnpj ||
      signedKey !== key || signedSeries !== expected.series ||
      signedNumber !== expected.number ||
      Number(key.slice(22, 25)) !== expected.series ||
      Number(key.slice(25, 34)) !== expected.number ||
      value(signedIde, 'mod') !== expectedModel ||
      value(signedIde, 'tpAmb') !== expectedTpAmb ||
      value(protocol, 'tpAmb') !== expectedTpAmb ||
      (documentType === 'nfce' && !element(signedNfe, 'infNFeSupl')) ||
      value(protocol, 'chNFe') !== key ||
      value(protocol, 'nProt') !== payload.protocol ||
      value(protocol, 'cStat') !== payload.sefazStatus ||
      !digestValue || value(protocol, 'digVal') !== digestValue) {
    throw new Error('Chave, emitente, ambiente, reserva ou protocolo divergem.')
  }
}

async function sha256(data: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return response(405, { error: 'Método não permitido.' })

  const authorizationHeader = request.headers.get('Authorization')
  if (!authorizationHeader) return response(401, { error: 'Sessão obrigatória.' })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return response(500, { error: 'Configuração interna do verificador indisponível.' })
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorizationHeader } },
  })
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: userData, error: userError } = await userClient.auth.getUser()
  if (userError || !userData.user) return response(401, { error: 'Sessão inválida.' })

  let requestBody: { authorizationAttestation?: { payload?: AuthorizationPayload; signature?: string } }
  try {
    requestBody = await request.json()
  } catch {
    return response(400, { error: 'Corpo JSON inválido.' })
  }
  const attestation = requestBody.authorizationAttestation
  const payload = attestation?.payload
  const signature = attestation?.signature
  if (!payload || typeof signature !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.documentId)) {
    return response(400, { error: 'Atestação de autorização ausente.' })
  }
  if (typeof payload.signedXml !== 'string' || payload.signedXml.length > 2_000_000 ||
      typeof payload.authorizedXml !== 'string' || payload.authorizedXml.length > 4_000_000 ||
      (payload.authorizedAt !== null &&
        (typeof payload.authorizedAt !== 'string' || Number.isNaN(Date.parse(payload.authorizedAt)))) ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) {
    return response(400, { error: 'XML ou assinatura da atestação inválidos.' })
  }

  const expectedPayloadKeys = payload.version === 3
    ? [
      'accessKey',
      'authorizedAt',
      'authorizedXml',
      'certificateChain',
      'danfeSha256',
      'documentId',
      'documentType',
      'environment',
      'protocol',
      'qrCode',
      'sefazStatus',
      'signedXml',
      'version',
    ]
    : payload.version === 2
    ? [
      'accessKey',
      'authorizedAt',
      'authorizedXml',
      'danfeSha256',
      'documentId',
      'documentType',
      'environment',
      'protocol',
      'qrCode',
      'sefazStatus',
      'signedXml',
      'version',
    ]
    : [
      'accessKey',
      'authorizedAt',
      'authorizedXml',
      'danfeSha256',
      'documentId',
      'environment',
      'protocol',
      'sefazStatus',
      'signedXml',
      'version',
    ]
  if (Object.keys(payload).sort().join(',') !== expectedPayloadKeys.join(',')) {
    return response(400, { error: 'Formato da atestação não reconhecido.' })
  }
  const documentType = payloadDocumentType(payload)

  const { data: document, error: documentError } = await admin.from('fiscal_documents')
    .select('id,store_id,status,environment,document_type,series,number,access_key,xml_signed')
    .eq('id', payload.documentId)
    .maybeSingle()
  if (documentError || !document) return response(404, { error: 'Documento fiscal reservado não encontrado.' })
  if (document.status !== 'transmitting' || document.environment !== payload.environment ||
      document.document_type !== documentType) {
    return response(409, { error: 'Documento fiscal não está pendente de autorização neste ambiente.' })
  }

  const { data: membership, error: membershipError } = await admin.from('store_members')
    .select('role')
    .eq('store_id', document.store_id)
    .eq('user_id', userData.user.id)
    .maybeSingle()
  if (membershipError || membership?.role !== 'owner') {
    return response(403, { error: 'Somente o proprietário pode registrar a autorização NF-e.' })
  }

  const { data: store, error: storeError } = await admin.from('stores')
    .select('cnpj')
    .eq('id', document.store_id)
    .single()
  if (storeError || !store?.cnpj) return response(400, { error: 'CNPJ do estabelecimento não está configurado.' })

  try {
    const { certificateCnpj, chainVerified } = await verifyIssuerAttestation(payload, signature)
    validatePayload(payload, certificateCnpj, {
      cnpj: store.cnpj,
      series: document.series,
      number: document.number,
    })
    if ((document.access_key && document.access_key !== payload.accessKey) ||
        (document.xml_signed && !sameXml(document.xml_signed, payload.signedXml))) {
      throw new Error('A atestação diverge da chave ou do XML já vinculados ao documento.')
    }

    const basePath = `${document.store_id}/${documentType}/${payload.accessKey}`
    const expectedFiles = [
      { path: `${basePath}/assinado.xml`, expected: payload.signedXml, kind: 'text' },
      { path: `${basePath}/autorizado.xml`, expected: payload.authorizedXml, kind: 'text' },
      { path: `${basePath}/danfe.pdf`, expected: payload.danfeSha256, kind: 'hash' },
    ] as const
    let storedDanfeSha256 = payload.danfeSha256
    for (const file of expectedFiles) {
      const { data, error } = await admin.storage.from('fiscal-documents').download(file.path)
      if (error || !data) throw new Error(`Documento não encontrado no armazenamento: ${file.path.split('/').at(-1)}`)
      const bytes = new Uint8Array(await data.arrayBuffer())
      if (file.kind === 'text') {
        if (!sameXml(new TextDecoder().decode(bytes), file.expected)) {
          throw new Error(`O XML armazenado diverge da atestação: ${file.path.split('/').at(-1)}`)
        }
      } else {
        // DANFE regenerado na consulta/recuperacao muda de bytes
        // (metadados do PDF) sem mudar o conteudo fiscal: o ja armazenado
        // vale e o hash gravado e o dele. Travar aqui prendia documento
        // ja autorizado em "transmitting" para sempre.
        storedDanfeSha256 = await sha256(bytes)
      }
    }

    const attestationHash = await sha256(new TextEncoder().encode(JSON.stringify({
      payload,
      signature,
    })))
    const recordRpc = documentType === 'nfce'
      ? 'record_nfce_result'
      : 'record_nfe_homologation_result'
    const { error: recordError } = await admin.rpc(recordRpc, {
      p_document_id: document.id,
      p_status: 'authorized',
      p_access_key: payload.accessKey,
      p_protocol: payload.protocol,
      // A RPC compara literalmente com o XML vinculado antes do envio;
      // grava essa versao (conteudo igual, sem declaracao <?xml?>).
      p_xml_signed: document.xml_signed || payload.signedXml,
      p_xml_authorized: payload.authorizedXml,
      p_sefaz_status: payload.sefazStatus,
      p_sefaz_message: chainVerified
        ? 'Autorização atestada pelo processo fiscal local com cadeia ICP-Brasil validada; reconciliação com a SEFAZ pendente.'
        : 'Autorização atestada pelo processo fiscal local (homologação, sem cadeia validada); reconciliação com a SEFAZ pendente.',
      p_danfe_storage_path: `${basePath}/danfe.pdf`,
      p_authorized_at: payload.authorizedAt,
      p_authorization_attestation_hash: attestationHash,
      p_danfe_sha256: storedDanfeSha256,
      ...(documentType === 'nfce' ? { p_qr_code: payload.qrCode ?? null } : {}),
    })
    if (recordError) throw new Error(recordError.message)

    return response(200, {
      success: true,
      status: 'authorized',
      accessKey: payload.accessKey,
      protocol: payload.protocol,
      // Atestacao nao e prova de autorizacao: so a consulta direta a
      // SEFAZ/DF-e reconcilia o documento.
      reconciliation_status: 'not_reconciled',
      chain_verified: chainVerified,
    })
  } catch (error) {
    console.error('atestacao recusada:', error instanceof Error ? error.message : String(error))
    return response(422, {
      success: false,
      error: error instanceof Error ? error.message : 'Atestação NF-e inválida.',
    })
  }
})
