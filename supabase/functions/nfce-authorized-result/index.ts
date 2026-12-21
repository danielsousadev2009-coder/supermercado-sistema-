import { createClient } from 'npm:@supabase/supabase-js@2'
import { verificarAssinatura } from 'npm:@brasil-fiscal/nfe@2.0.9'
import forge from 'npm:node-forge@1.3.1'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type AuthorizationPayload = {
  version: 1
  documentId: string
  environment: 'homologacao' | 'producao'
  accessKey: string
  protocol: string
  sefazStatus: string
  authorizedAt: string | null
  signedXml: string
  authorizedXml: string
  danfceSha256: string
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
): Promise<string> {
  const certificateBase64 = /<X509Certificate>([\s\S]*?)<\/X509Certificate>/
    .exec(payload.signedXml)?.[1]?.replace(/\s/g, '')
  if (!certificateBase64) throw new Error('O XML assinado não contém o certificado do emitente.')

  const certificateDer = forge.util.decode64(certificateBase64)
  const certificate = forge.pki.certificateFromAsn1(
    forge.asn1.fromDer(certificateDer),
  )
  const commonName = String(certificate.subject.getField('CN')?.value ?? '')
  const issuerName = certificate.issuer.attributes.map(attribute => String(attribute.value)).join(' ')
  const certificateCnpj = /(\d{14})\s*$/.exec(commonName)?.[1]
  if (!certificateCnpj) throw new Error('O certificado da atestação não identifica um CNPJ.')
  if (!issuerName.includes('ICP-Brasil')) {
    throw new Error('O certificado da atestação não pertence à cadeia ICP-Brasil.')
  }
  const now = new Date()
  if (now < certificate.validity.notBefore || now > certificate.validity.notAfter) {
    throw new Error('O certificado da atestação está fora da validade.')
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
  if (!verified) throw new Error('A assinatura da atestação local não confere.')
  return certificateCnpj
}

function validatePayload(
  payload: AuthorizationPayload,
  certificateCnpj: string,
  expected: { cnpj: string; series: number; number: number },
) {
  if (payload.version !== 1 || !['homologacao', 'producao'].includes(payload.environment) ||
      !validAccessKey(payload.accessKey) || !/^\d{15}$/.test(payload.protocol) ||
      !['100', '150'].includes(payload.sefazStatus) ||
      !/^[0-9a-f]{64}$/.test(payload.danfceSha256)) {
    throw new Error('A atestação não contém um resultado de autorização válido.')
  }

  const signedNfc = element(payload.signedXml, 'NFe')
  const authorizedNfc = element(payload.authorizedXml, 'NFe')
  const signedInfo = element(signedNfc ?? '', 'infNFe')
  const signedIde = element(signedInfo ?? '', 'ide')
  const signedEmit = element(signedInfo ?? '', 'emit')
  const supplementaryInfo = element(signedNfc ?? '', 'infNFeSupl')
  const protocol = element(payload.authorizedXml, 'infProt')
  if (!/<nfeProc\b/.test(payload.authorizedXml) || !signedNfc ||
      signedNfc !== authorizedNfc || !signedInfo || !signedIde ||
      !signedEmit || !supplementaryInfo ||
      !element(supplementaryInfo, 'qrCode') || !protocol) {
    throw new Error('O XML NFC-e protocolado não corresponde ao XML assinado ou não contém QR Code.')
  }
  const signature = verificarAssinatura(payload.signedXml)
  if (!signature.valida ||
      signature.certificado?.documento?.replace(/\D/g, '') !== certificateCnpj ||
      signature.id !== `NFe${payload.accessKey}` ||
      signature.digestValue !== value(protocol, 'digVal')) {
    throw new Error(`A assinatura XML da NFC-e é inválida: ${signature.motivo ?? 'certificado ou digest divergente'}.`)
  }

  const environment = payload.environment === 'producao' ? '1' : '2'
  const key = payload.accessKey
  const storeCnpj = expected.cnpj.replace(/\D/g, '')
  const signedSeries = Number(value(signedIde, 'serie'))
  const signedNumber = Number(value(signedIde, 'nNF'))
  const digestValue = value(payload.signedXml, 'DigestValue')
  if (key.slice(20, 22) !== '65' || key.slice(6, 20) !== storeCnpj ||
      value(signedEmit, 'CNPJ')?.replace(/\D/g, '') !== storeCnpj ||
      certificateCnpj !== storeCnpj ||
      signedInfo.match(/\bId="NFe(\d{44})"/)?.[1] !== key ||
      signedSeries !== expected.series || signedNumber !== expected.number ||
      Number(key.slice(22, 25)) !== expected.series ||
      Number(key.slice(25, 34)) !== expected.number ||
      value(signedIde, 'mod') !== '65' || value(signedIde, 'tpAmb') !== environment ||
      value(protocol, 'tpAmb') !== environment ||
      value(protocol, 'chNFe') !== key ||
      value(protocol, 'nProt') !== payload.protocol ||
      value(protocol, 'cStat') !== payload.sefazStatus ||
      !digestValue || value(protocol, 'digVal') !== digestValue) {
    throw new Error('Chave, emitente, modelo, ambiente, reserva ou protocolo divergem.')
  }
}

async function sha256(data: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

function decodeBase64(value: string) {
  const binary = atob(value)
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}

async function storeImmutable(
  admin: ReturnType<typeof createClient>,
  path: string,
  contents: Uint8Array,
  contentType: string,
) {
  const storage = admin.storage.from('fiscal-documents')
  const { error } = await storage.upload(path, contents, { contentType, upsert: false })
  if (!error) return

  const { data, error: downloadError } = await storage.download(path)
  if (downloadError || !data) throw new Error(`Não foi possível salvar o documento fiscal: ${error.message}`)
  const existing = new Uint8Array(await data.arrayBuffer())
  if (existing.length !== contents.length ||
      existing.some((byte, index) => byte !== contents[index])) {
    throw new Error(`Já existe um arquivo fiscal diferente em ${path.split('/').at(-1)}.`)
  }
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

  let requestBody: {
    authorizationAttestation?: { payload?: AuthorizationPayload; signature?: string }
    danfceBase64?: string
  }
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
      typeof requestBody.danfceBase64 !== 'string' ||
      requestBody.danfceBase64.length > 11_000_000 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(requestBody.danfceBase64) ||
      (payload.authorizedAt !== null &&
        (typeof payload.authorizedAt !== 'string' || Number.isNaN(Date.parse(payload.authorizedAt)))) ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) {
    return response(400, { error: 'XML ou assinatura da atestação inválidos.' })
  }

  const expectedPayloadKeys = [
    'accessKey',
    'authorizedAt',
    'authorizedXml',
    'danfceSha256',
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

  const { data: document, error: documentError } = await admin.from('fiscal_documents')
    .select('id,store_id,status,environment,document_type,series,number,access_key,xml_signed')
    .eq('id', payload.documentId)
    .maybeSingle()
  if (documentError || !document) return response(404, { error: 'Reserva NFC-e não encontrada.' })
  if (document.status !== 'transmitting' || document.document_type !== 'nfce' ||
      document.environment !== payload.environment) {
    return response(409, { error: 'A reserva NFC-e não está pendente neste ambiente.' })
  }

  const { data: membership, error: membershipError } = await admin.from('store_members')
    .select('role')
    .eq('store_id', document.store_id)
    .eq('user_id', userData.user.id)
    .maybeSingle()
  if (membershipError || !membership) {
    return response(403, { error: 'Somente membro autenticado da loja pode registrar a autorização NFC-e.' })
  }

  const { data: store, error: storeError } = await admin.from('stores')
    .select('cnpj')
    .eq('id', document.store_id)
    .single()
  if (storeError || !store?.cnpj) return response(400, { error: 'CNPJ do estabelecimento não está configurado.' })

  try {
    const certificateCnpj = await verifyIssuerAttestation(payload, signature)
    validatePayload(payload, certificateCnpj, {
      cnpj: store.cnpj,
      series: document.series,
      number: document.number,
    })
    if ((document.access_key && document.access_key !== payload.accessKey) ||
        (document.xml_signed && document.xml_signed !== payload.signedXml)) {
      throw new Error('A atestação diverge da chave ou do XML já vinculados à reserva.')
    }

    const basePath = `${document.store_id}/nfce/${payload.accessKey}`
    const danfce = decodeBase64(requestBody.danfceBase64)
    if (danfce.length < 5 || danfce.length > 8_000_000 ||
        new TextDecoder().decode(danfce.subarray(0, 4)) !== '%PDF' ||
        await sha256(danfce) !== payload.danfceSha256) {
      throw new Error('O DANFCE não corresponde ao hash assinado ou não é um PDF válido.')
    }
    await storeImmutable(admin, `${basePath}/assinado.xml`, new TextEncoder().encode(payload.signedXml), 'application/xml')
    await storeImmutable(admin, `${basePath}/autorizado.xml`, new TextEncoder().encode(payload.authorizedXml), 'application/xml')
    await storeImmutable(admin, `${basePath}/danfce.pdf`, danfce, 'application/pdf')

    const attestationHash = await sha256(new TextEncoder().encode(JSON.stringify({
      payload,
      signature,
    })))
    const { error: recordError } = await admin.rpc('record_nfce_authorized_result', {
      p_document_id: document.id,
      p_access_key: payload.accessKey,
      p_protocol: payload.protocol,
      p_xml_signed: payload.signedXml,
      p_xml_authorized: payload.authorizedXml,
      p_sefaz_status: payload.sefazStatus,
      p_sefaz_message: 'Autorização NFC-e confirmada pelo processo local e atestação validada.',
      p_danfce_storage_path: `${basePath}/danfce.pdf`,
      p_authorized_at: payload.authorizedAt,
      p_authorization_attestation_hash: attestationHash,
      p_danfce_sha256: payload.danfceSha256,
    })
    if (recordError) throw new Error(recordError.message)
    return response(200, {
      success: true,
      status: 'authorized',
      accessKey: payload.accessKey,
      protocol: payload.protocol,
    })
  } catch (error) {
    return response(422, {
      success: false,
      error: error instanceof Error ? error.message : 'Atestação NFC-e inválida.',
    })
  }
})
