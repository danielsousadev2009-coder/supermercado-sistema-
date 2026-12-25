const forge = require('node-forge')
const https = require('node:https')
const { createHash } = require('node:crypto')
const nfeSignatureDiagnostic = require('./nfe-signature-diagnostic.cjs')
const {
  validateCertificate,
  createFiscalProvider,
  NfeDistribuicaoProvider,
  isCnpjValid,
} = require('@adatechnology/fiscal-provider')
const {
  DefaultXmlBuilder,
  DefaultXmlSigner,
  GerarCupomUseCase,
  ManifestacaoUseCase,
  NFeCore,
  NodeHttpSefazTransport,
  verificarAssinatura,
  getSefazUrl,
} = require('@brasil-fiscal/nfe')
const dfeEntry = require('./dfe-entry.cjs')

const NFE_DISTRIBUTION_ENDPOINTS = {
  homologacao: 'https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
  producao: 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
}
const NFE_MA_HOMOLOGATION_STATUS_ENDPOINT = getSefazUrl(
  'MA',
  'homologacao',
  'NFeStatusServico',
)
const NFE_AUTHORIZATION_STATUSES = new Set(['100', '150'])
// Denegação: documento denegado pela SEFAZ (numeração consumida, sem retransmissão).
const NFCE_DENIAL_STATUSES = new Set(['110', '301', '302', '303'])
const FISCAL_ENVIRONMENTS = new Set(['homologacao', 'producao'])
const UF_IBGE_CODES = {
  RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17',
  MA: '21', PI: '22', CE: '23', RN: '24', PB: '25', PE: '26', AL: '27',
  SE: '28', BA: '29', MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41',
  SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53',
}

function normalizeFiscalEnvironment(value) {
  const environment = String(value || '').trim().toLowerCase()
  return FISCAL_ENVIRONMENTS.has(environment) ? environment : null
}

function tpAmbForEnvironment(environment) {
  return environment === 'producao' ? 1 : 2
}

function normalizeUf(value, fallback = 'MA') {
  const uf = String(value || fallback || '').trim().toUpperCase()
  return Object.hasOwn(UF_IBGE_CODES, uf) ? uf : null
}

// Trava de produção: produção nunca é padrão silencioso. Exige ambiente
// explícito 'producao' E confirmação explícita na requisição.
function productionGateError(environment, productionConfirmed) {
  if (environment === 'producao' && productionConfirmed !== true) {
    return 'Emissão em produção exige confirmação explícita (productionConfirmed). Nenhuma nota foi transmitida.'
  }
  return null
}

function extractQrCodeFromSignedXml(signedXml) {
  const match = /<qrCode>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/qrCode>/
    .exec(String(signedXml || ''))
  return match?.[1]?.trim() || null
}

function isNfeAuthorizationStatus(status) {
  return NFE_AUTHORIZATION_STATUSES.has(String(status || ''))
}

function isValidNfeAuthorizationProtocol(protocol) {
  return /^\d{15}$/.test(String(protocol || ''))
}

function xmlElement(xml, name) {
  return new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?</${name}>`).exec(xml)?.[0] || null
}

function xmlValue(xml, name) {
  return new RegExp(`<${name}\\b[^>]*>([^<]*)</${name}>`).exec(xml)?.[1]?.trim() || null
}

function validNfeAccessKeyCheckDigit(accessKey) {
  const body = accessKey.slice(0, 43)
  let weight = 2
  let sum = 0
  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += Number(body[index]) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  const remainder = sum % 11
  const checkDigit = remainder < 2 ? 0 : 11 - remainder
  return Number(accessKey[43]) === checkDigit
}

function createVerifiedSefazTransport() {
  return new NodeHttpSefazTransport({ rejectUnauthorized: true })
}

// C11: o mesmo transport.send executa status do servico, consulta de
// protocolo e autorizacao. Somente o envelope de autorizacao contem <NFe>;
// qualquer outra operacao passa intacta (url, soapAction, xml, pfx, senha).
// No envelope de autorizacao, o XML assinado e verificado e entregue ao
// callback onSignedXml (persistencia previa) ANTES do envio real: se a
// verificacao ou a persistencia falhar, nada e transmitido.
function installAuthorizationTransportInterceptor(transport, {
  verifySignedXml,
  onSignedXml = null,
  requireQrCode = false,
  modelLabel = 'NF-e',
} = {}) {
  const send = transport.send.bind(transport)
  const state = { signedXml: '', authorizationAttempted: false }
  transport.send = async request => {
    const xml = typeof request?.xml === 'string' ? request.xml : ''
    const match = xml.match(/<NFe\b[\s\S]*?<\/NFe>/)
    if (!match) return send(request)
    state.signedXml = match[0]
    const verification = await verifySignedXml(state.signedXml)
    if (!verification.valid) {
      throw new Error(`XML ${modelLabel} bloqueado antes da transmissão: ${verification.error}`)
    }
    if (requireQrCode && !extractQrCodeFromSignedXml(state.signedXml)) {
      throw new Error(`XML ${modelLabel} bloqueado antes da transmissão: QR Code (infNFeSupl) ausente.`)
    }
    if (onSignedXml) {
      await onSignedXml({
        signedXml: state.signedXml,
        accessKey: state.signedXml.match(/Id="NFe(\d{44})"/)?.[1] || null,
        qrCode: extractQrCodeFromSignedXml(state.signedXml),
      })
    }
    state.authorizationAttempted = true
    return send(request)
  }
  return state
}

function createForgeNfeCertificateProvider(certificadoBase64, certificadoSenha) {
  return {
    async load() {
      let p12
      let certificate
      let privateKey
      try {
        const pfxDer = forge.util.decode64(certificadoBase64)
        const pfxAsn1 = forge.asn1.fromDer(pfxDer)
        p12 = forge.pkcs12.pkcs12FromAsn1(pfxAsn1, certificadoSenha)
        const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })
        const keyBag = keyBags[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0]
        privateKey = keyBag?.key
        const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })
        certificate = certBags[forge.pki.oids.certBag]?.find(
          bag => bag.cert?.publicKey &&
            keyBag?.key &&
            bag.cert.publicKey.n?.compareTo(keyBag.key.n) === 0 &&
            bag.cert.publicKey.e?.compareTo(keyBag.key.e) === 0,
        )?.cert
      } catch {
        throw new Error('Não foi possível abrir o certificado A1 local. Verifique o arquivo PFX/P12 e a senha.')
      }
      if (!privateKey || !certificate) {
        throw new Error('O certificado A1 não contém uma chave privada e certificado público compatíveis.')
      }
      const notAfter = certificate.validity.notAfter
      if (!notAfter || notAfter.getTime() < Date.now()) {
        throw new Error('O certificado A1 está expirado.')
      }
      return {
        pfx: Buffer.from(certificadoBase64, 'base64'),
        password: certificadoSenha,
        notAfter,
        privateKey: forge.pki.privateKeyToPem(privateKey),
        certPem: forge.pki.certificateToPem(certificate),
      }
    },
  }
}

function classifyNfeConnectionError(error) {
  const causes = []
  for (let current = error, depth = 0; current && depth < 4; current = current.cause, depth += 1) {
    causes.push({
      code: String(current.code || '').toUpperCase(),
      message: String(current.message || ''),
    })
  }
  const codes = causes.map(cause => cause.code)
  const messages = causes.map(cause => cause.message).join(' ').toLowerCase()

  if (codes.some(code => /ERR_TLS|ERR_SSL|^CERT_|SELF_SIGNED_CERT|UNABLE_TO_VERIFY/.test(code))) {
    return 'tls'
  }
  if (codes.some(code => [
    'ENOTFOUND',
    'EAI_AGAIN',
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ECONNABORTED',
  ].includes(code))) {
    return 'network'
  }
  if (/safeStorage|armazenamento criptografado|chaveiro|decrypt|ciphertext|descriptograf/.test(messages)) return 'local_storage'
  if (/pfx|p12|pkcs12|private key|certificate|certificado|senha/.test(messages)) return 'certificate'
  if (/sefaz|soap|cstat|webservice/.test(messages)) return 'sefaz'
  return 'unknown'
}

function isNfeStatusServiceAvailable(result) {
  return String(result?.cStat) === '107' && result?.emOperacao === true
}

function buildNfeConnectionDiagnostic({
  certificateStatus = 'not_checked',
  tlsStatus = 'not_tested',
  serviceStatus = 'not_tested',
  sefazStatus = null,
  errorCategory = null,
} = {}) {
  return {
    model: '55',
    environment: 'homologacao',
    endpoint: NFE_MA_HOMOLOGATION_STATUS_ENDPOINT,
    checks: [
      { name: 'Certificado A1 local', status: certificateStatus },
      { name: 'TLS/mTLS', status: tlsStatus },
      { name: 'Serviço de status SEFAZ', status: serviceStatus, cStat: sefazStatus },
      { name: 'Credenciamento NF-e 55', status: 'not_verified' },
    ],
    errorCategory,
    sideEffects: {
      nfeTransmitted: false,
      numberReserved: false,
      fiscalDataChanged: false,
      authorizationChanged: false,
    },
  }
}

function validateSefazAuthorizationResult({
  signedXml,
  authorizedXml,
  accessKey,
  protocol,
  sefazStatus,
  environment = 'homologacao',
  model = '55',
  issuerCnpj,
  series,
  number,
}) {
  const fail = error => ({ valid: false, error })
  const normalizedEnvironment = normalizeFiscalEnvironment(environment)
  if (!normalizedEnvironment) return fail('Ambiente fiscal inválido na autorização.')
  if (!['55', '65'].includes(String(model))) return fail('Modelo fiscal inválido na autorização.')
  const expectedTpAmb = String(tpAmbForEnvironment(normalizedEnvironment))
  if (!/^\d{44}$/.test(String(accessKey || '')) || !validNfeAccessKeyCheckDigit(accessKey)) {
    return fail('A chave de acesso NF-e é inválida.')
  }
  if (!isValidNfeAuthorizationProtocol(protocol) || !isNfeAuthorizationStatus(sefazStatus)) {
    return fail('O retorno da SEFAZ não contém protocolo ou status de autorização válido.')
  }
  if (typeof signedXml !== 'string' || typeof authorizedXml !== 'string' ||
      !/<nfeProc\b/.test(authorizedXml)) {
    return fail('A resposta não contém XML protocolado pela SEFAZ.')
  }

  const signedNfe = xmlElement(signedXml, 'NFe')
  const authorizedNfe = xmlElement(authorizedXml, 'NFe')
  const signedInfo = xmlElement(signedNfe || '', 'infNFe')
  const authorizedInfo = xmlElement(authorizedNfe || '', 'infNFe')
  const protocolXml = xmlElement(authorizedXml, 'protNFe')
  const protocolInfo = xmlElement(protocolXml || '', 'infProt')
  const issuerXml = xmlElement(signedInfo || '', 'emit')
  const identificationXml = xmlElement(signedInfo || '', 'ide')
  if (!signedNfe || !authorizedNfe || !signedInfo || !authorizedInfo ||
      !protocolInfo || !issuerXml || !identificationXml) {
    return fail('O XML assinado ou o protocolo da SEFAZ está incompleto.')
  }
  if (signedNfe !== authorizedNfe) {
    return fail('O XML da NF-e autorizada diverge do XML assinado transmitido.')
  }

  const signature = verificarAssinatura(signedXml)
  if (!signature.valida || !signature.certificado?.documento) {
    return fail(`A assinatura da NF-e não é válida: ${signature.motivo || 'certificado sem CNPJ'}.`)
  }
  const now = Date.now()
  if (signature.certificado.validoDe.getTime() > now || signature.certificado.validoAte.getTime() < now) {
    return fail('O certificado da assinatura da NF-e está fora do período de validade.')
  }

  const keyCnpj = accessKey.slice(6, 20)
  const keyModel = accessKey.slice(20, 22)
  const keySeries = Number(accessKey.slice(22, 25))
  const keyNumber = Number(accessKey.slice(25, 34))
  const signedId = signedInfo.match(/\bId="NFe(\d{44})"/)?.[1]
  const signedCnpj = xmlValue(issuerXml, 'CNPJ')?.replace(/\D/g, '')
  const signedSeries = Number(xmlValue(identificationXml, 'serie'))
  const signedNumber = Number(xmlValue(identificationXml, 'nNF'))
  const expectedCnpj = String(issuerCnpj || keyCnpj).replace(/\D/g, '')
  if (signedId !== accessKey || keyModel !== String(model) || keyCnpj !== expectedCnpj ||
      signedCnpj !== expectedCnpj || signature.certificado.documento.replace(/\D/g, '') !== expectedCnpj) {
    return fail('A chave, o XML assinado e o CNPJ do emitente não correspondem.')
  }
  if (keySeries !== signedSeries || keyNumber !== signedNumber ||
      (series !== undefined && Number(series) !== signedSeries) ||
      (number !== undefined && Number(number) !== signedNumber)) {
    return fail('A série ou o número da NF-e não correspondem à numeração reservada.')
  }
  if (xmlValue(identificationXml, 'tpAmb') !== expectedTpAmb ||
      xmlValue(protocolInfo, 'tpAmb') !== expectedTpAmb ||
      xmlValue(identificationXml, 'mod') !== String(model)) {
    return fail(`O documento ou o protocolo não pertencem ao ambiente ${normalizedEnvironment} modelo ${model}.`)
  }
  if (xmlValue(protocolInfo, 'chNFe') !== accessKey ||
      xmlValue(protocolInfo, 'nProt') !== String(protocol) ||
      xmlValue(protocolInfo, 'cStat') !== String(sefazStatus) ||
      xmlValue(protocolInfo, 'digVal') !== signature.digestValue) {
    return fail('O protocolo da SEFAZ não corresponde à chave, ao status ou ao conteúdo assinado.')
  }
  return { valid: true }
}

function validateNfeAuthorizationResult(result, { issuerCnpj, series, number } = {}) {
  if (!isNfeAuthorizationStatus(result?.codigoStatus)) {
    return {
      valid: false,
      error: 'A SEFAZ não retornou um cStat de autorização NF-e conhecido.',
    }
  }
  return validateSefazAuthorizationResult({
    signedXml: result.xmlAssinado,
    authorizedXml: result.xmlProtocolado,
    accessKey: result.chaveAcesso,
    protocol: result.protocolo,
    sefazStatus: result.codigoStatus,
    environment: 'homologacao',
    issuerCnpj,
    series,
    number,
  })
}

function buildNfePostTransmissionFailure(error, result, signedXml) {
  const accessKey = result?.chaveAcesso || String(signedXml || '').match(/Id="NFe(\d{44})"/)?.[1] || null
  const detail = error instanceof Error ? error.message : 'Falha inesperada.'
  const receipt = result?.recibo || null
  return {
    success: false,
    status: 'transmission_error',
    sefazStatus: result?.codigoStatus || null,
    error: `A resposta da SEFAZ foi recebida, mas o processamento local não terminou: ${detail}.${receipt ? ` Recibo ${receipt}.` : ''} Consulte esta NF-e antes de tentar novamente; a numeração pode ter sido consumida.`,
    accessKey,
    signedXml: result?.xmlAssinado || signedXml || null,
    ...(receipt ? { receipt } : {}),
    numberMayHaveBeenConsumed: true,
  }
}

function resolveNfeReceiptResult(
  transmission,
  receiptResult,
  { issuerCnpj, series, number } = {},
) {
  const accessKey = String(transmission?.chaveAcesso || '')
  const protocols = Array.isArray(receiptResult?.protocolos) ? receiptResult.protocolos : []
  const protocol = protocols.find(item => item?.chaveAcesso === accessKey)
  if (String(receiptResult?.cStat) !== '104' || !protocol) {
    return {
      kind: 'pending',
      sefazStatus: String(receiptResult?.cStat || ''),
      message: String(receiptResult?.xMotivo || 'A SEFAZ ainda não disponibilizou o resultado do recibo.'),
      accessKey,
      receipt: transmission?.recibo || null,
    }
  }
  if (!isNfeAuthorizationStatus(protocol.cStat)) {
    if (!/^\d{3}$/.test(String(protocol.cStat || ''))) {
      return {
        kind: 'pending',
        sefazStatus: String(protocol.cStat || ''),
        message: 'A resposta do recibo contém um status inválido; consulte novamente antes de retransmitir.',
        accessKey,
        receipt: transmission?.recibo || null,
      }
    }
    return {
      kind: 'rejected',
      sefazStatus: String(protocol.cStat),
      message: String(protocol.xMotivo || 'A NF-e foi rejeitada no processamento do lote.'),
      accessKey,
      receipt: transmission?.recibo || null,
    }
  }
  const xmlProtocolado = receiptResult.xmlProtocolado?.[accessKey]
  if (!xmlProtocolado || !isValidNfeAuthorizationProtocol(protocol.protocolo)) {
    return {
      kind: 'pending',
      sefazStatus: String(protocol.cStat),
      message: 'A resposta do recibo não contém o protocolo/XML completo para confirmar a autorização.',
      accessKey,
      receipt: transmission?.recibo || null,
    }
  }
  const validation = validateNfeAuthorizationResult({
    xmlAssinado: transmission?.xmlAssinado,
    xmlProtocolado,
    chaveAcesso: accessKey,
    protocolo: protocol.protocolo,
    codigoStatus: protocol.cStat,
  }, {
    issuerCnpj,
    series,
    number,
  })
  if (!validation.valid) {
    return {
      kind: 'pending',
      sefazStatus: String(protocol.cStat),
      message: `A resposta de autorização não passou na validação local: ${validation.error} Consulte novamente antes de retransmitir.`,
      accessKey,
      receipt: transmission?.recibo || null,
    }
  }
  return {
    kind: 'authorized',
    sefazStatus: String(protocol.cStat),
    message: String(protocol.xMotivo || receiptResult.xMotivo || ''),
    accessKey,
    protocol: String(protocol.protocolo),
    authorizedAt: protocol.dataRecebimento || null,
    xmlProtocolado,
    receipt: transmission?.recibo || null,
  }
}

function createFiscalAuthorizationAttestation({
  documentId,
  documentType = 'nfe',
  environment = 'homologacao',
  accessKey,
  protocol,
  sefazStatus,
  authorizedAt,
  signedXml,
  authorizedXml,
  danfe,
  qrCode = null,
  privateKeyPem,
  certificateChain = null,
}) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(documentId || ''))) {
    throw new Error('Documento reservado inválido para atestar autorização fiscal.')
  }
  const normalizedEnvironment = normalizeFiscalEnvironment(environment)
  if (!normalizedEnvironment || !['nfe', 'nfce'].includes(documentType)) {
    throw new Error('Tipo de documento ou ambiente inválido para atestar autorização fiscal.')
  }
  // Versão 1 mantém o formato histórico da NF-e em homologação; a versão 2
  // carrega tipo de documento, ambiente e QR Code (NFC-e); a versão 3
  // (Fase 1/C9) inclui a cadeia ICP-Brasil do PFX para o servidor validar
  // até a AC Raiz Brasileira. Produção só é aceita com v3.
  const chain = Array.isArray(certificateChain)
    ? certificateChain.filter(value => typeof value === 'string' && value.length > 0)
    : []
  const payload = chain.length > 0
    ? {
      version: 3,
      documentId,
      documentType,
      environment: normalizedEnvironment,
      accessKey,
      protocol,
      sefazStatus,
      authorizedAt: authorizedAt || null,
      signedXml,
      authorizedXml,
      danfeSha256: createHash('sha256').update(danfe).digest('hex'),
      qrCode: qrCode || null,
      certificateChain: chain,
    }
    : documentType === 'nfe' && normalizedEnvironment === 'homologacao'
    ? {
      version: 1,
      documentId,
      environment: 'homologacao',
      accessKey,
      protocol,
      sefazStatus,
      authorizedAt: authorizedAt || null,
      signedXml,
      authorizedXml,
      danfeSha256: createHash('sha256').update(danfe).digest('hex'),
    }
    : {
      version: 2,
      documentId,
      documentType,
      environment: normalizedEnvironment,
      accessKey,
      protocol,
      sefazStatus,
      authorizedAt: authorizedAt || null,
      signedXml,
      authorizedXml,
      danfeSha256: createHash('sha256').update(danfe).digest('hex'),
      qrCode: qrCode || null,
    }
  const digest = forge.md.sha256.create()
  digest.update(JSON.stringify(payload), 'utf8')
  const privateKey = forge.pki.privateKeyFromPem(privateKeyPem)
  const signature = forge.util.encode64(privateKey.sign(digest))
  return { payload, signature }
}

function createNfeAuthorizationAttestation(input) {
  return createFiscalAuthorizationAttestation({
    ...input,
    documentType: 'nfe',
    environment: 'homologacao',
  })
}

function privateKeyFromPfx(certificateBase64, password) {
  const pfxAsn1 = forge.asn1.fromDer(forge.util.decode64(certificateBase64))
  const p12 = forge.pkcs12.pkcs12FromAsn1(pfxAsn1, password)
  const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })
  const keyBag = keyBags[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0]
  if (!keyBag?.key) throw new Error('Não foi possível extrair a chave privada local para a atestação NF-e.')
  return forge.pki.privateKeyToPem(keyBag.key)
}

// Cadeia (intermediarios + raiz) do PFX em DER base64, sem o certificado
// folha (que ja vai no XML assinado). Ordenada do emissor da folha ate a
// raiz quando os nomes permitem; o servidor reconstrói a cadeia de qualquer
// forma e nao confia na ordem.
function certificateChainFromPfx(certificateBase64, password) {
  try {
    const pfxAsn1 = forge.asn1.fromDer(forge.util.decode64(certificateBase64))
    const p12 = forge.pkcs12.pkcs12FromAsn1(pfxAsn1, password)
    const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })
    const keyBag = keyBags[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0]
    const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })
    const certs = (certBags[forge.pki.oids.certBag] || [])
      .map(bag => bag.cert)
      .filter(Boolean)
    const leaf = certs.find(cert =>
      cert.publicKey && keyBag?.key &&
      cert.publicKey.n?.compareTo(keyBag.key.n) === 0 &&
      cert.publicKey.e?.compareTo(keyBag.key.e) === 0)
    const nameKey = name => name.attributes
      .map(attribute => `${attribute.type || attribute.shortName || ''}=${attribute.value}`)
      .sort().join('|')
    const pool = certs.filter(cert => cert !== leaf)
    const ordered = []
    let current = leaf
    while (current && pool.length > 0) {
      const index = pool.findIndex(cert => nameKey(cert.subject) === nameKey(current.issuer))
      if (index < 0) break
      const [issuer] = pool.splice(index, 1)
      ordered.push(issuer)
      if (nameKey(issuer.subject) === nameKey(issuer.issuer)) break
      current = issuer
    }
    return [...ordered, ...pool].map(cert =>
      forge.util.encode64(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes()))
  } catch {
    return []
  }
}

function postMutualTlsSoap(endpoint, certificate, soapBody) {
  return new Promise((resolve, reject) => {
    const request = https.request(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/soap+xml; charset=utf-8',
        SOAPAction: '"http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse"',
      },
      cert: certificate.certificatePem,
      key: certificate.privateKeyPem,
    }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`SEFAZ NFeDistribuicaoDFe retornou HTTP ${response.statusCode}.`))
          return
        }
        resolve(Buffer.concat(chunks).toString('utf8'))
      })
    })
    request.setTimeout(30_000, () => request.destroy(new Error('Timeout ao consultar a distribuição DF-e da SEFAZ.')))
    request.on('error', reject)
    request.end(soapBody, 'utf8')
  })
}

function createNfeDistributionProvider() {
  const provider = new NfeDistribuicaoProvider()
  if (typeof provider.fetchSefaz !== 'function') {
    throw new Error('A versão instalada do provedor não oferece o transporte DF-e esperado.')
  }

  provider.fetchSefaz = (config, certificate, soapBody) => {
    const endpoint = NFE_DISTRIBUTION_ENDPOINTS[config.environment]
    if (!endpoint) throw new Error('Ambiente inválido para consulta DF-e.')
    return postMutualTlsSoap(endpoint, certificate, soapBody)
  }
  return provider
}

function validateCertificateMetadata(certificateBuffer) {
  try {
    const binary = certificateBuffer.toString('binary')
    const asn1 = forge.asn1.fromDer(binary)
    forge.pki.certificateFromAsn1(asn1)
    return {
      valid: false,
      reason: 'Arquivo P12/PFX não deve ser convertido como DER puro',
    }
  } catch (error) {
    return {
      valid: false,
      reason: 'Validação completa exige senha e biblioteca P12',
      details: error.message,
    }
  }
}

function validateNfeConnectionRequest(body) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const cnpj = String(input.cnpj || '').replace(/\D/g, '')
  if (input.environment !== 'homologacao') {
    return { valid: false, error: 'O teste de conexão NF-e está restrito à homologação.' }
  }
  if (String(input.uf || '').toUpperCase() !== 'MA') {
    return { valid: false, error: 'A conexão NF-e está configurada somente para emitentes do Maranhão (MA).' }
  }
  if (!isCnpjValid(cnpj)) {
    return { valid: false, error: 'Informe um CNPJ válido para conferir o certificado local.' }
  }

  return {
    valid: true,
    cnpj,
    uf: 'MA',
    environment: 'homologacao',
  }
}

// Fase 2: busca DF-e nos dois ambientes (produção com confirmação
// explícita), por NSU ou por chave. Validação mora em dfe-entry.cjs.
function validateNfeDistributionRequest(body) {
  const validation = dfeEntry.validateDfeSyncRequest(body)
  if (validation.valid && !isCnpjValid(validation.cnpj)) {
    return { valid: false, error: 'Informe um CNPJ válido.' }
  }
  return validation
}

// Manifestação do destinatário com o A1 local. Ciência libera o XML
// completo; os demais tipos só por ação explícita da tela (bridge valida).
async function manifestIncomingNfe(input, deps = {}) {
  const useCase = deps.manifestacaoUseCase || new ManifestacaoUseCase({
    certificate: createForgeNfeCertificateProvider(
      input.certificadoBase64, input.certificadoSenha),
    transport: deps.transport || createVerifiedSefazTransport(),
    xmlSigner: deps.xmlSigner || new DefaultXmlSigner(),
    environment: input.environment === 'producao' ? 'production' : 'homologation',
  })
  const methods = {
    ciencia: 'ciencia',
    confirmacao: 'confirmar',
    desconhecimento: 'desconhecer',
    naoRealizada: 'naoRealizada',
  }
  const method = methods[input.type]
  if (!method) throw new Error('Tipo de manifestação inválido.')
  const result = await useCase[method]({
    chaveAcesso: input.accessKey,
    cnpj: input.cnpj,
    justificativa: input.justification || undefined,
  })
  return {
    cStat: result.cStat,
    xMotivo: result.xMotivo,
    tpEvento: result.tpEvento || dfeEntry.MANIFESTATION_TYPES[input.type].tpEvento,
    dhRegEvento: result.dhRegEvento || null,
    xmlProtocolado: result.xmlProtocolado || null,
  }
}

// DANFE em PDF a partir do XML guardado (nota de entrada DF-e ou emitida).
// Geração local, sem certificado e sem SEFAZ: a biblioteca fiscal desenha o
// layout padrão (emitente, destinatário, itens, impostos, totais, chave com
// código de barras) fiel ao XML. Resumo (resNFe) não tem itens nem DANFE:
// precisa dar ciência e baixar o XML completo primeiro.
async function generateDanfePdf(input, deps = {}) {
  const xml = typeof input?.xml === 'string' ? input.xml.trim() : ''
  if (!xml) {
    return { success: false, status: 'missing_xml', error: 'Esta nota ainda não tem o XML completo. Dê ciência da operação e baixe o XML para ver o DANFE.' }
  }
  if (/<resNFe[\s>]/.test(xml) || !/<infNFe[\s>]/.test(xml)) {
    return { success: false, status: 'summary_only', error: 'Só o resumo da nota foi baixado. Dê ciência da operação e baixe o XML completo para ver o DANFE.' }
  }
  const accessKey = xml.match(/<infNFe[^>]*\bId="NFe(\d{44})"/)?.[1] || null
  if (!accessKey) {
    return { success: false, status: 'invalid_xml', error: 'O XML guardado não tem chave de acesso válida; não é possível gerar o DANFE.' }
  }
  const expectedKey = String(input.accessKey || '').replace(/\D/g, '')
  if (expectedKey && expectedKey !== accessKey) {
    return { success: false, status: 'key_mismatch', error: 'O XML guardado não corresponde à chave desta nota; DANFE não gerado.' }
  }
  const model = xml.match(/<ide>[\s\S]*?<mod>(\d{2})<\/mod>/)?.[1] || accessKey.slice(20, 22)
  if (!['55', '65'].includes(model)) {
    return { success: false, status: 'unsupported_model', error: `Modelo ${model} não tem DANFE suportado.` }
  }
  const danfeFn = deps.danfeFn || (async authorizedXml => {
    const provider = NFeCore.create({})
    return provider.danfe(authorizedXml)
  })
  const pdf = await danfeFn(xml)
  const buffer = Buffer.isBuffer(pdf) ? pdf : Buffer.from(pdf)
  if (!buffer.subarray(0, 4).equals(Buffer.from('%PDF'))) {
    return { success: false, status: 'invalid_pdf', error: 'A geração do DANFE não retornou um PDF válido.' }
  }
  return {
    success: true,
    accessKey,
    model,
    danfeBase64: buffer.toString('base64'),
  }
}

function objectValue(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function isCpfValid(value) {
  const cpf = String(value || '').replace(/\D/g, '')
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false
  const calculateDigit = (length) => {
    let total = 0
    for (let index = 0; index < length; index += 1) {
      total += Number(cpf[index]) * (length + 1 - index)
    }
    const remainder = (total * 10) % 11
    return remainder === 10 ? 0 : remainder
  }
  return calculateDigit(9) === Number(cpf[9]) && calculateDigit(10) === Number(cpf[10])
}

function taxGroupForSale(group, amount, quantity, field, exemptCodes = []) {
  const profile = objectValue(group)
  if (!profile || !profile.cst) return { error: `${field}.cst` }
  const cst = String(profile.cst)
  const clean = { ...profile }
  delete clean.baseCalculo
  delete clean.valor
  if (exemptCodes.includes(cst)) return { value: { cst } }

  if (cst === '03' && ['pis', 'cofins'].includes(String(field).toLowerCase())) {
    const rate = profile.aliquotaPorUnidade === null || profile.aliquotaPorUnidade === undefined ||
      profile.aliquotaPorUnidade === ''
      ? Number.NaN
      : Number(profile.aliquotaPorUnidade)
    if (!Number.isFinite(rate) || rate < 0) return { error: `${field}.aliquotaPorUnidade` }
    return {
      value: {
        ...clean,
        cst,
        quantidade: quantity,
        aliquotaPorUnidade: rate,
        valor: roundMoney(quantity * rate),
      },
    }
  }

  const rate = profile.aliquota === null || profile.aliquota === undefined || profile.aliquota === ''
    ? Number.NaN
    : Number(profile.aliquota)
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    return { error: `${field}.aliquota` }
  }
  const reduction = Number(profile.percentualReducaoBase || 0)
  if (!Number.isFinite(reduction) || reduction < 0 || reduction > 100) {
    return { error: `${field}.percentualReducaoBase` }
  }
  const baseCalculo = roundMoney(amount * (1 - reduction / 100))
  return {
    value: {
      ...clean,
      cst,
      baseCalculo,
      aliquota: rate,
      valor: roundMoney(baseCalculo * rate / 100),
      ...(reduction ? { percentualReducaoBase: reduction } : {}),
    },
  }
}

function taxStGroupForSale(group, amount, quantity, field) {
  const profile = objectValue(group)
  if (!profile) return {}
  const percentage = profile.aliquota === null || profile.aliquota === undefined || profile.aliquota === ''
    ? Number.NaN
    : Number(profile.aliquota)
  const perUnit = profile.aliquotaPorUnidade === null || profile.aliquotaPorUnidade === undefined ||
    profile.aliquotaPorUnidade === ''
    ? Number.NaN
    : Number(profile.aliquotaPorUnidade)
  if (Number.isFinite(percentage) && percentage >= 0 && percentage <= 100) {
    return {
      value: {
        baseCalculo: amount,
        aliquota: percentage,
        valor: roundMoney(amount * percentage / 100),
        ...(profile.compoeTotal === undefined ? {} : { compoeTotal: Number(profile.compoeTotal) }),
      },
    }
  }
  if (Number.isFinite(perUnit) && perUnit >= 0) {
    return {
      value: {
        quantidade: quantity,
        aliquotaPorUnidade: perUnit,
        valor: roundMoney(quantity * perUnit),
        ...(profile.compoeTotal === undefined ? {} : { compoeTotal: Number(profile.compoeTotal) }),
      },
    }
  }
  return { error: `${field}.aliquota ou ${field}.aliquotaPorUnidade` }
}

function buildNfeProductFromSaleItem(item, index, lineDiscount, crt, requiresIcmsUfDest) {
  const profile = objectValue(item.product?.product_nfe_sales_profiles)
    || (Array.isArray(item.product?.product_nfe_sales_profiles)
      ? objectValue(item.product.product_nfe_sales_profiles[0])
      : null)
  const missing = []
  if (!profile) return { missing: [`${item.name}: perfil fiscal da venda`] }
  if (!/^\d{8}$/.test(String(profile.ncm || ''))) missing.push(`${item.name}: NCM`)
  if (!/^\d{4}$/.test(String(profile.cfop || ''))) missing.push(`${item.name}: CFOP`)
  if (!/^[0-8]$/.test(String(profile.origin || ''))) missing.push(`${item.name}: origem da mercadoria`)

  const amount = roundMoney(Number(item.total) - lineDiscount)
  const quantity = Number(item.quantity)
  const icmsProfile = objectValue(profile.icms)
  const usesCsosn = crt === 1 || crt === 2
  const icmsCode = usesCsosn ? icmsProfile?.csosn : icmsProfile?.cst
  if (!icmsCode) missing.push(`${item.name}: ${usesCsosn ? 'ICMS.csosn' : 'ICMS.cst'} conforme CRT ${crt}`)
  const noIcmsCodes = usesCsosn ? ['102', '103', '300', '400'] : ['40', '41', '50']
  let icms = null
  if (icmsProfile && icmsCode) {
    const tax = { ...icmsProfile, origem: Number(profile.origin) }
    delete tax.cst
    delete tax.csosn
    if (usesCsosn) tax.csosn = String(icmsCode)
    else tax.cst = String(icmsCode)
    if (noIcmsCodes.includes(String(icmsCode))) {
      delete tax.baseCalculo
      delete tax.valor
      icms = tax
    } else if (
      (usesCsosn && String(icmsCode) !== '900') ||
      (!usesCsosn && !['00', '20'].includes(String(icmsCode)))
    ) {
      missing.push(`${item.name}: ICMS ${icmsCode} exige regra de cálculo específica; informe o tratamento fiscal adequado antes de transmitir`)
    } else {
      const rate = icmsProfile.aliquota === null || icmsProfile.aliquota === undefined || icmsProfile.aliquota === ''
        ? Number.NaN
        : Number(icmsProfile.aliquota)
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
        missing.push(`${item.name}: ICMS.aliquota`)
      } else {
        const reduction = Number(icmsProfile.percentualReducaoBase || 0)
        if (!Number.isFinite(reduction) || reduction < 0 || reduction > 100) {
          missing.push(`${item.name}: ICMS.percentualReducaoBase`)
        } else {
          const baseCalculo = roundMoney(amount * (1 - reduction / 100))
          icms = {
            ...tax,
            origem: Number(profile.origin),
            baseCalculo,
            aliquota: rate,
            valor: roundMoney(baseCalculo * rate / 100),
          }
        }
      }
    }
  }

  const icmsUfDest = objectValue(profile.icms_uf_dest)
  if (requiresIcmsUfDest && !icmsUfDest) {
    missing.push(`${item.name}: ICMS da UF de destino (ICMSUFDest)`)
  }
  if (requiresIcmsUfDest && icmsUfDest &&
      (icmsUfDest.aliquotaInterna === undefined || icmsUfDest.aliquotaInterestadual === undefined)) {
    missing.push(`${item.name}: ICMSUFDest.aliquotaInterna e aliquotaInterestadual`)
  }

  const pisResult = taxGroupForSale(profile.pis, amount, quantity, 'PIS', ['04', '05', '06', '07', '08', '09'])
  const cofinsResult = taxGroupForSale(profile.cofins, amount, quantity, 'COFINS', ['04', '05', '06', '07', '08', '09'])
  if (pisResult.error) missing.push(`${item.name}: ${pisResult.error}`)
  if (cofinsResult.error) missing.push(`${item.name}: ${cofinsResult.error}`)
  if (missing.length) return { missing }

  const product = {
    numero: index + 1,
    codigo: String(item.product?.barcode || item.product_id),
    descricao: String(item.name),
    ncm: String(profile.ncm),
    cfop: String(profile.cfop),
    unidade: String(item.product?.unit || 'UN'),
    quantidade: quantity,
    valorUnitario: Number(item.unit_price),
    valorTotal: Number(item.total),
    ...(profile.cest ? { cest: String(profile.cest) } : {}),
    ...(lineDiscount ? { valorDesconto: lineDiscount } : {}),
    icms,
    pis: pisResult.value,
    cofins: cofinsResult.value,
  }

  const ipiProfile = objectValue(profile.ipi)
  if (ipiProfile) {
    const ipiResult = taxGroupForSale(ipiProfile, amount, quantity, 'IPI', ['03', '04', '05', '51', '52', '53', '54', '55'])
    if (ipiResult.error) missing.push(`${item.name}: ${ipiResult.error}`)
    else product.ipi = ipiResult.value
  }
  const ibsCbsProfile = objectValue(profile.ibs_cbs)
  if (ibsCbsProfile) {
    product.ibsCbs = {
      ...ibsCbsProfile,
      baseCalculo: amount,
      ...(ibsCbsProfile.ibsUf ? {
        ibsUf: { ...objectValue(ibsCbsProfile.ibsUf), valor: undefined },
      } : {}),
      ...(ibsCbsProfile.ibsMun ? {
        ibsMun: { ...objectValue(ibsCbsProfile.ibsMun), valor: undefined },
      } : {}),
      ...(ibsCbsProfile.cbs ? {
        cbs: { ...objectValue(ibsCbsProfile.cbs), valor: undefined },
      } : {}),
    }
  }
  if (icmsUfDest) product.icmsUfDest = icmsUfDest
  if (profile.ii) {
    missing.push(`${item.name}: II exige cálculo específico da operação de importação; não use valores da nota de compra`)
  }
  const selectiveTaxProfile = objectValue(profile.imposto_seletivo)
  if (selectiveTaxProfile) {
    const rate = selectiveTaxProfile.aliquota === null || selectiveTaxProfile.aliquota === undefined ||
      selectiveTaxProfile.aliquota === ''
      ? Number.NaN
      : Number(selectiveTaxProfile.aliquota)
    const specificRate = selectiveTaxProfile.aliquotaEspecifica === undefined
      ? 0
      : Number(selectiveTaxProfile.aliquotaEspecifica)
    if (!selectiveTaxProfile.cst || !selectiveTaxProfile.cClassTrib ||
        !selectiveTaxProfile.unidadeTributavel ||
        !Number.isFinite(rate) || rate < 0 ||
        !Number.isFinite(specificRate) || specificRate < 0) {
      missing.push(`${item.name}: Imposto Seletivo exige CST, classificação, unidade e alíquotas aplicáveis`)
    } else {
      product.impostoSeletivo = {
        ...selectiveTaxProfile,
        baseCalculo: amount,
        aliquota: rate,
        quantidadeTributavel: quantity,
        valor: roundMoney(amount * rate / 100 + quantity * specificRate),
      }
    }
  }
  const pisStResult = taxStGroupForSale(profile.pis_st, amount, quantity, `${item.name}: PIS-ST`)
  const cofinsStResult = taxStGroupForSale(profile.cofins_st, amount, quantity, `${item.name}: COFINS-ST`)
  if (pisStResult.error) missing.push(pisStResult.error)
  else if (pisStResult.value) product.pisSt = pisStResult.value
  if (cofinsStResult.error) missing.push(cofinsStResult.error)
  else if (cofinsStResult.value) product.cofinsSt = cofinsStResult.value
  return { product, missing }
}

function buildNfeHomologationPayload(input) {
  const missing = []
  const sale = objectValue(input?.sale) || {}
  const company = objectValue(input?.company) || {}
  const configuration = objectValue(input?.configuration) || {}
  const recipient = objectValue(input?.recipient) || {}
  const items = Array.isArray(sale.items) ? sale.items : []
  const payments = Array.isArray(sale.payments) ? sale.payments : []
  const issuerCnpj = String(company.cnpj || '').replace(/\D/g, '')
  const recipientDocument = String(recipient.document || '').replace(/\D/g, '')
  const crt = Number(configuration.crt)
  const series = Number(configuration.series)
  const number = Number(configuration.number)
  const consumidorFinal = configuration.consumidorFinal === '' || configuration.consumidorFinal == null
    ? Number.NaN
    : Number(configuration.consumidorFinal)
  const presencaComprador = configuration.presencaComprador === '' || configuration.presencaComprador == null
    ? Number.NaN
    : Number(configuration.presencaComprador)
  const municipalityCode = String(company.municipalityCode || '')
  const uf = String(company.uf || '').toUpperCase()
  const recipientUf = String(recipient.uf || '').toUpperCase()
  const totalItems = items.reduce((sum, item) => sum + Number(item.total || 0), 0)
  const discount = Number(sale.discount || 0)
  const saleTotal = Number(sale.total)
  const paymentTotal = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0)

  if (configuration.environment !== 'homologacao') missing.push('ambiente homologacao')
  if (!isCnpjValid(issuerCnpj)) missing.push('CNPJ válido do emitente')
  if (!company.legalName) missing.push('razão social do emitente')
  if (!company.stateRegistration) missing.push('inscrição estadual do emitente')
  if (!company.street || !company.number || !company.neighborhood || !company.city) {
    missing.push('endereço completo do emitente')
  }
  if (!/^\d{8}$/.test(String(company.postalCode || '').replace(/\D/g, ''))) {
    missing.push('CEP do emitente')
  }
  if (!/^\d{7}$/.test(municipalityCode)) missing.push('código IBGE do município do emitente')
  if (uf !== 'MA') missing.push('UF MA')
  if (![1, 2, 3].includes(crt)) missing.push('CRT NF-e')
  if (!Number.isInteger(series) || series < 1 || series > 999) missing.push('série NF-e')
  if (!Number.isInteger(number) || number < 1) missing.push('número NF-e')
  if (!sale.number || !items.length) missing.push('itens de uma venda concluída')
  if (recipientDocument.length === 11 && !isCpfValid(recipientDocument)) {
    missing.push('CPF válido do destinatário')
  } else if (recipientDocument.length === 14 && !isCnpjValid(recipientDocument)) {
    missing.push('CNPJ válido do destinatário')
  } else if (![11, 14].includes(recipientDocument.length)) {
    missing.push('CPF/CNPJ válido do destinatário')
  }
  if (!recipient.name || !recipient.street || !recipient.number || !recipient.neighborhood || !recipient.city) {
    missing.push('endereço completo do destinatário')
  }
  if (!/^\d{8}$/.test(String(recipient.postalCode || '').replace(/\D/g, ''))) {
    missing.push('CEP do destinatário')
  }
  if (!/^\d{7}$/.test(String(recipient.municipalityCode || ''))) missing.push('código IBGE do município do destinatário')
  if (!/^[A-Z]{2}$/.test(recipientUf)) missing.push('UF do destinatário')
  if (![1, 2, 9].includes(Number(recipient.indicatorIe))) missing.push('indicador de inscrição estadual do destinatário')
  if (![0, 1].includes(consumidorFinal)) missing.push('indicador de consumidor final')
  if (![0, 1, 2, 3, 4, 5, 9].includes(presencaComprador)) missing.push('presença do comprador')
  if (!configuration.naturezaOperacao) missing.push('natureza da operação')
  if (!payments.length) missing.push('formas de pagamento da venda')
  if (!Number.isFinite(saleTotal) || !Number.isFinite(discount) ||
      Math.abs(roundMoney(totalItems - discount) - roundMoney(saleTotal)) > 0.01) {
    missing.push('totais da venda inconsistentes')
  }
  if (Math.abs(roundMoney(paymentTotal) - roundMoney(saleTotal)) > 0.01) {
    missing.push('pagamentos da venda não correspondem ao total')
  }

  const products = []
  const requiresIcmsUfDest = recipientUf !== uf && consumidorFinal === 1 && Number(recipient.indicatorIe) === 9
  let discountAllocated = 0
  items.forEach((item, index) => {
    const lineDiscount = index === items.length - 1
      ? roundMoney(discount - discountAllocated)
      : roundMoney(totalItems ? discount * Number(item.total) / totalItems : 0)
    discountAllocated = roundMoney(discountAllocated + lineDiscount)
    const built = buildNfeProductFromSaleItem(item, index, lineDiscount, crt, requiresIcmsUfDest)
    missing.push(...built.missing)
    if (built.product) products.push(built.product)
  })

  if (missing.length) return { valid: false, missing: [...new Set(missing)] }

  const paymentCodes = { cash: '01', credit: '03', debit: '04', pix: '17' }
  const formasPagamento = payments.map(payment => {
    const formaPagamento = paymentCodes[payment.method]
    if (!formaPagamento) {
      missing.push(`forma de pagamento não mapeada: ${String(payment.method)}`)
      return null
    }
    return { formaPagamento, valor: Number(payment.amount) }
  }).filter(Boolean)
  if (missing.length) return { valid: false, missing: [...new Set(missing)] }

  return {
    valid: true,
    cnpj: issuerCnpj,
    serie: series,
    numero: number,
    nfe: {
      identificacao: {
        naturezaOperacao: String(configuration.naturezaOperacao),
        tipoOperacao: 1,
        destinoOperacao: recipientUf === uf ? 1 : 2,
        finalidade: 1,
        consumidorFinal,
        presencaComprador,
        uf,
        municipio: municipalityCode,
        serie: series,
        numero: number,
        dataEmissao: new Date(),
        tipoEmissao: 1,
        tipoImpressao: 1,
        ambiente: 2,
        modelo: '55',
      },
      emitente: {
        cnpj: issuerCnpj,
        razaoSocial: String(company.legalName),
        inscricaoEstadual: String(company.stateRegistration),
        regimeTributario: crt,
        endereco: {
          logradouro: String(company.street),
          numero: String(company.number),
          bairro: String(company.neighborhood),
          codigoMunicipio: municipalityCode,
          municipio: String(company.city),
          uf,
          cep: String(company.postalCode || '').replace(/\D/g, ''),
        },
      },
      destinatario: {
        ...(recipientDocument.length === 11 ? { cpf: recipientDocument } : { cnpj: recipientDocument }),
        nome: String(recipient.name),
        indicadorIE: Number(recipient.indicatorIe),
        endereco: {
          logradouro: String(recipient.street),
          numero: String(recipient.number),
          bairro: String(recipient.neighborhood),
          codigoMunicipio: String(recipient.municipalityCode),
          municipio: String(recipient.city),
          uf: recipientUf,
          cep: String(recipient.postalCode || '').replace(/\D/g, ''),
        },
      },
      produtos: products,
      transporte: { modalidadeFrete: 9 },
      pagamento: { pagamentos: formasPagamento },
      informacoesComplementares: `Venda ${String(sale.number)}.`,
    },
  }
}

function validateNfeHomologationRequest(body) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const nfe = input.nfe && typeof input.nfe === 'object' && !Array.isArray(input.nfe)
    ? input.nfe
    : {}
  const identification = nfe.identificacao || {}
  const issuer = nfe.emitente || {}
  const recipient = nfe.destinatario || {}
  const missing = []

  if (input.environment !== 'homologacao') missing.push('ambiente homologacao')
  if (identification.modelo !== '55') missing.push('identificacao.modelo 55')
  if (Number(identification.ambiente) !== 2) missing.push('identificacao.ambiente 2')
  if (!Number.isInteger(Number(identification.serie)) || Number(identification.serie) < 1) {
    missing.push('identificacao.serie')
  }
  if (!Number.isInteger(Number(identification.numero)) || Number(identification.numero) < 1) {
    missing.push('identificacao.numero')
  }
  if (!identification.naturezaOperacao) missing.push('identificacao.naturezaOperacao')
  if (!issuer.cnpj || !issuer.regimeTributario || !issuer.endereco) {
    missing.push('emitente CNPJ, regime tributario e endereco')
  }
  if (issuer.cnpj && String(issuer.cnpj).replace(/\D/g, '').length !== 14) {
    missing.push('emitente.cnpj valido')
  }
  if (!recipient.cpf && !recipient.cnpj) missing.push('destinatario.cpf ou destinatario.cnpj')
  if (!recipient.nome || !recipient.endereco) {
    missing.push('destinatario.nome e endereco')
  }
  if (!Array.isArray(nfe.produtos) || nfe.produtos.length === 0) {
    missing.push('produtos')
  } else {
    nfe.produtos.forEach((product, index) => {
      const label = `produtos[${index + 1}]`
      if (!/^\d{8}$/.test(String(product.ncm || ''))) missing.push(`${label}.ncm`)
      if (!/^\d{4}$/.test(String(product.cfop || ''))) missing.push(`${label}.cfop`)
      if (!Number.isInteger(Number(product.icms?.origem)) || Number(product.icms?.origem) < 0 ||
          Number(product.icms?.origem) > 8) {
        missing.push(`${label}.icms.origem`)
      }
      if (!product.icms?.cst && !product.icms?.csosn) missing.push(`${label}.icms.cst ou csosn`)
      if (!product.pis?.cst) missing.push(`${label}.pis.cst`)
      if (!product.cofins?.cst) missing.push(`${label}.cofins.cst`)
    })
  }

  if (missing.length) {
    return {
      valid: false,
      error: 'Dados fiscais da venda incompletos.',
      missing,
    }
  }

  if (identification.uf !== 'MA' || issuer.endereco.uf !== 'MA') {
    return {
      valid: false,
      error: 'A emissao NF-e de homologacao esta configurada somente para emitentes do Maranhao (MA).',
    }
  }

  if (Number(issuer.regimeTributario) !== Number(input.crt)) {
    return {
      valid: false,
      error: 'O regime tributario do XML diverge do CRT salvo na configuracao fiscal.',
    }
  }

  try {
    new DefaultXmlBuilder().build(nfe)
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : 'Dados fiscais invalidos para gerar NF-e.',
    }
  }

  return {
    valid: true,
    nfe,
    cnpj: String(issuer.cnpj).replace(/\D/g, ''),
    serie: Number(identification.serie),
    numero: Number(identification.numero),
  }
}

async function emitNfeHomologation({
  nfe,
  documentId,
  certificadoBase64,
  certificadoSenha,
  cnpj,
  deps = {},
}) {
  if (!nfe || !certificadoBase64 || !certificadoSenha) {
    throw new Error('NF-e de homologacao exige XML de venda e certificado A1 configurado localmente.')
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(documentId || ''))) {
    throw new Error('Reserve uma numeração NF-e antes de transmitir.')
  }
  const certificate = validateCertificate(certificadoBase64, certificadoSenha)
  if (!certificate.valid || !certificate.hasCnpj || !certificate.hasClientAuth) {
    throw new Error('Certificado A1 invalido, sem CNPJ ou sem autenticacao TLS de cliente.')
  }
  const certificateCnpj = String(certificate.cnpj || '').replace(/\D/g, '')
  if (!/^\d{14}$/.test(certificateCnpj) || certificateCnpj !== String(cnpj || '').replace(/\D/g, '')) {
    throw new Error('O CNPJ do certificado nao corresponde ao emitente da NF-e.')
  }

  const xml = new DefaultXmlBuilder().build(nfe)
  const transport = deps.transportFactory
    ? deps.transportFactory()
    : createVerifiedSefazTransport()
  const verify = deps.verifySignedXmlFn ||
    (input => nfeSignatureDiagnostic.verifyNfeSignatureDiagnostic(input))
  const transportState = installAuthorizationTransportInterceptor(transport, {
    modelLabel: 'NF-e',
    verifySignedXml: signedXml => verify({
      signedXml,
      expectedCnpj: certificateCnpj,
      expectedEnvironment: 'homologacao',
      expectedSeries: nfe.identificacao.serie,
      expectedNumber: nfe.identificacao.numero,
    }),
    onSignedXml: deps.onSignedXml || null,
  })
  const signedXmlOf = () => transportState.signedXml
  const provider = deps.providerFactory ? deps.providerFactory({ transport }) : NFeCore.create({
    pfx: Buffer.from(certificadoBase64, 'base64'),
    senha: certificadoSenha,
    certificate: createForgeNfeCertificateProvider(certificadoBase64, certificadoSenha),
    ambiente: 'homologacao',
    uf: 'MA',
    sincrono: true,
    xmlBuilder: { build: () => xml },
    transport,
  })
  let serviceStatus
  try {
    serviceStatus = await provider.statusServico({ modelo: '55' })
  } catch (error) {
    return {
      success: false,
      status: 'sefaz_unavailable',
      sefazStatus: null,
      message: error instanceof Error ? error.message : 'Serviço SEFAZ indisponível.',
      numberMayHaveBeenConsumed: false,
    }
  }
  if (String(serviceStatus.cStat) !== '107' || !serviceStatus.emOperacao) {
    return {
      success: false,
      status: 'sefaz_unavailable',
      sefazStatus: serviceStatus.cStat,
      message: serviceStatus.xMotivo,
      numberMayHaveBeenConsumed: false,
    }
  }

  let result
  try {
    result = await provider.transmitir(nfe)
  } catch (error) {
    const accessKey = signedXmlOf().match(/Id="NFe(\d{44})"/)?.[1] || null
    const rejected = error?.name === 'SefazRejectError' && /^\d{3}$/.test(String(error?.cStat || ''))
    return {
      success: false,
      status: rejected ? 'rejected' : 'transmission_error',
      sefazStatus: typeof error?.cStat === 'string' ? error.cStat : null,
      message: error instanceof Error ? error.message : 'A resposta da SEFAZ não pôde ser confirmada.',
      accessKey,
      signedXml: signedXmlOf() || null,
      numberMayHaveBeenConsumed: rejected ? true : transportState.authorizationAttempted,
    }
  }
  if (!result.autorizada && result.recibo) {
    try {
      const receiptResult = await provider.consultarRecibo(result.recibo, {
        modelo: '55',
        nfesAssinadas: [result.xmlAssinado],
      })
      const receiptResolution = resolveNfeReceiptResult(result, receiptResult, {
        issuerCnpj: cnpj,
        series: nfe.identificacao.serie,
        number: nfe.identificacao.numero,
      })
      if (receiptResolution.kind === 'pending') {
        return {
          success: false,
          status: 'transmission_error',
          sefazStatus: receiptResolution.sefazStatus,
          error: `${receiptResolution.message} Recibo ${result.recibo}. Consulte novamente antes de tentar outra transmissão.`,
          accessKey: receiptResolution.accessKey,
          signedXml: result.xmlAssinado,
          receipt: result.recibo,
          numberMayHaveBeenConsumed: true,
        }
      }
      if (receiptResolution.kind === 'rejected') {
        return {
          success: false,
          status: 'rejected',
          sefazStatus: receiptResolution.sefazStatus,
          error: receiptResolution.message,
          accessKey: receiptResolution.accessKey,
          signedXml: result.xmlAssinado,
          receipt: result.recibo,
          numberMayHaveBeenConsumed: true,
        }
      }
      result = {
        ...result,
        autorizada: true,
        codigoStatus: receiptResolution.sefazStatus,
        motivo: receiptResolution.message,
        chaveAcesso: receiptResolution.accessKey,
        protocolo: receiptResolution.protocol,
        dataAutorizacao: receiptResolution.authorizedAt
          ? new Date(receiptResolution.authorizedAt)
          : undefined,
        xmlProtocolado: receiptResolution.xmlProtocolado,
      }
    } catch (error) {
      return buildNfePostTransmissionFailure(error, result, signedXmlOf())
    }
  }
  try {
    const authorization = validateNfeAuthorizationResult(result, {
      issuerCnpj: cnpj,
      series: nfe.identificacao.serie,
      number: nfe.identificacao.numero,
    })
    if (!authorization.valid) {
      const authorizationStatus = isNfeAuthorizationStatus(result.codigoStatus)
      return {
        success: false,
        status: authorizationStatus ? 'transmission_error' : 'not_authorized',
        sefazStatus: result.codigoStatus,
        error: authorizationStatus
          ? `A SEFAZ indicou possível autorização, mas a resposta não pôde ser validada: ${authorization.error} Consulte a situação antes de retransmitir.`
          : authorization.error,
        accessKey: result.chaveAcesso,
        signedXml: result.xmlAssinado,
        ...(authorizationStatus ? {
          receipt: result.recibo || null,
          numberMayHaveBeenConsumed: true,
        } : {}),
      }
    }

    const danfe = await provider.danfe(result.xmlProtocolado)
    const authorizationAttestation = createNfeAuthorizationAttestation({
      documentId,
      accessKey: result.chaveAcesso,
      protocol: result.protocolo,
      sefazStatus: result.codigoStatus,
      authorizedAt: result.dataAutorizacao?.toISOString() || null,
      signedXml: result.xmlAssinado,
      authorizedXml: result.xmlProtocolado,
      danfe,
      privateKeyPem: privateKeyFromPfx(certificadoBase64, certificadoSenha),
      certificateChain: certificateChainFromPfx(certificadoBase64, certificadoSenha),
    })
    return {
      success: true,
      status: 'authorized',
      environment: 'homologacao',
      sefazStatus: result.codigoStatus,
      message: result.motivo,
      accessKey: result.chaveAcesso,
      protocol: result.protocolo,
      authorizedAt: result.dataAutorizacao?.toISOString() || null,
      signedXml: result.xmlAssinado,
      authorizedXml: result.xmlProtocolado,
      danfeBase64: danfe.toString('base64'),
      authorizationAttestation,
    }
  } catch (error) {
    return buildNfePostTransmissionFailure(error, result, signedXmlOf())
  }
}

async function consultNfeHomologation({
  certificadoBase64,
  certificadoSenha,
  accessKey,
  signedXml,
  documentId,
}) {
  if (!/^\d{44}$/.test(String(accessKey || '')) || !signedXml) {
    throw new Error('Consulta NF-e exige chave de acesso e XML assinado armazenado.')
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(documentId || ''))) {
    throw new Error('Documento NF-e reservado inválido para consulta.')
  }
  const certificate = validateCertificate(certificadoBase64, certificadoSenha)
  if (!certificate.valid || !certificate.hasCnpj || !certificate.hasClientAuth) {
    throw new Error('Certificado A1 inválido, sem CNPJ ou sem autenticação TLS de cliente.')
  }
  const certificateCnpj = String(certificate.cnpj || '').replace(/\D/g, '')
  if (certificateCnpj !== accessKey.slice(6, 20)) {
    throw new Error('O CNPJ do certificado não corresponde à chave de acesso da NF-e.')
  }
  const provider = NFeCore.create({
    pfx: Buffer.from(certificadoBase64, 'base64'),
    senha: certificadoSenha,
    certificate: createForgeNfeCertificateProvider(certificadoBase64, certificadoSenha),
    ambiente: 'homologacao',
    uf: 'MA',
    transport: createVerifiedSefazTransport(),
  })
  const result = await provider.consultarProtocolo(accessKey, signedXml)
  if (!isNfeAuthorizationStatus(result.codigoStatus) ||
      !result.xmlProtocolado ||
      !isValidNfeAuthorizationProtocol(result.protocolo)) {
    return {
      success: false,
      status: 'transmission_error',
      sefazStatus: result.codigoStatus,
      message: isNfeAuthorizationStatus(result.codigoStatus)
        ? 'A SEFAZ indicou possível autorização, mas não retornou protocolo e XML completos. Mantenha a nota pendente e consulte novamente; não retransmita.'
        : `${result.motivo || 'A consulta não confirmou uma autorização.'} O resultado permanece pendente; consulte novamente antes de retransmitir.`,
      numberMayHaveBeenConsumed: true,
    }
  }
  const authorization = validateNfeAuthorizationResult({
    xmlAssinado: signedXml,
    xmlProtocolado: result.xmlProtocolado,
    chaveAcesso: accessKey,
    protocolo: result.protocolo,
    codigoStatus: result.codigoStatus,
  }, {
    issuerCnpj: certificateCnpj,
    series: Number(accessKey.slice(22, 25)),
    number: Number(accessKey.slice(25, 34)),
  })
  if (!authorization.valid) {
    throw new Error(authorization.error)
  }
  const danfe = await provider.danfe(result.xmlProtocolado)
  const authorizationAttestation = createNfeAuthorizationAttestation({
    documentId,
    accessKey,
    protocol: result.protocolo,
    sefazStatus: result.codigoStatus,
    authorizedAt: result.dataAutorizacao?.toISOString() || null,
    signedXml,
    authorizedXml: result.xmlProtocolado,
    danfe,
    privateKeyPem: privateKeyFromPfx(certificadoBase64, certificadoSenha),
    certificateChain: certificateChainFromPfx(certificadoBase64, certificadoSenha),
  })
  return {
    success: true,
    status: 'authorized',
    environment: 'homologacao',
    sefazStatus: result.codigoStatus,
    message: result.motivo,
    accessKey,
    protocol: result.protocolo,
    authorizedAt: result.dataAutorizacao?.toISOString() || null,
    signedXml,
    authorizedXml: result.xmlProtocolado,
    danfeBase64: danfe.toString('base64'),
    authorizationAttestation,
  }
}

async function testNfeHomologationConnection({ certificadoBase64, certificadoSenha }) {
  const certificate = validateCertificate(certificadoBase64, certificadoSenha)
  if (!certificate.valid || !certificate.hasCnpj || !/^\d{14}$/.test(
    String(certificate.cnpj || '').replace(/\D/g, ''),
  ) || !certificate.hasClientAuth) {
    throw new Error('Certificado A1 inválido, sem CNPJ ou sem autenticação TLS de cliente.')
  }
  const provider = NFeCore.create({
    pfx: Buffer.from(certificadoBase64, 'base64'),
    senha: certificadoSenha,
    certificate: createForgeNfeCertificateProvider(certificadoBase64, certificadoSenha),
    ambiente: 'homologacao',
    uf: 'MA',
    transport: createVerifiedSefazTransport(),
  })
  const result = await provider.statusServico({ modelo: '55' })
  return {
    success: isNfeStatusServiceAvailable(result),
    status: result.cStat,
    message: result.xMotivo,
    environment: 'homologacao',
    endpoint: NFE_MA_HOMOLOGATION_STATUS_ENDPOINT,
  }
}

// ---------------------------------------------------------------------------
// NFC-e modelo 65
// ---------------------------------------------------------------------------

function validateNfceConnectionRequest(body) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const cnpj = String(input.cnpj || '').replace(/\D/g, '')
  const environment = normalizeFiscalEnvironment(input.environment)
  if (!environment) {
    return { valid: false, error: 'Informe o ambiente da NFC-e: homologacao ou producao.' }
  }
  const gate = productionGateError(environment, input.productionConfirmed)
  if (gate) return { valid: false, error: gate }
  const uf = normalizeUf(input.uf)
  if (!uf) return { valid: false, error: 'Informe uma UF válida para a conexão NFC-e.' }
  if (!isCnpjValid(cnpj)) {
    return { valid: false, error: 'Informe um CNPJ válido para conferir o certificado local.' }
  }
  return { valid: true, cnpj, uf, environment }
}

const NFCE_PAYMENT_CODES = {
  cash: { formaPagamento: '01' },
  credit: { formaPagamento: '03' },
  debit: { formaPagamento: '04' },
  // Fiado da loja: crédito loja, pagamento a prazo.
  store_credit: { formaPagamento: '05', indicadorPagamento: 1 },
  pix: { formaPagamento: '17' },
  transfer: { formaPagamento: '18' },
  other: { formaPagamento: '99', descricao: 'Outros' },
}

function buildNfcePayload(input) {
  const missing = []
  const sale = objectValue(input?.sale) || {}
  const company = objectValue(input?.company) || {}
  const configuration = objectValue(input?.configuration) || {}
  const recipient = objectValue(input?.recipient) || {}
  const items = Array.isArray(sale.items) ? sale.items : []
  const payments = Array.isArray(sale.payments) ? sale.payments : []
  const issuerCnpj = String(company.cnpj || '').replace(/\D/g, '')
  const recipientDocument = String(recipient.document || '').replace(/\D/g, '')
  const environment = normalizeFiscalEnvironment(configuration.environment)
  const uf = normalizeUf(configuration.uf || company.uf)
  const crt = Number(configuration.crt)
  const series = Number(configuration.series)
  const number = Number(configuration.number)
  const municipalityCode = String(company.municipalityCode || '')
  const totalItems = items.reduce((sum, item) => sum + Number(item.total || 0), 0)
  const discount = Number(sale.discount || 0)
  const saleTotal = Number(sale.total)
  const troco = roundMoney(Number(configuration.troco ?? sale.troco ?? sale.change ?? 0))
  const paymentTotal = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0)

  if (!environment) missing.push('ambiente homologacao ou producao')
  const gate = environment
    ? productionGateError(environment, configuration.productionConfirmed)
    : null
  if (gate) missing.push('confirmação explícita de produção')
  if (!uf) missing.push('UF válida do emitente')
  if (!isCnpjValid(issuerCnpj)) missing.push('CNPJ válido do emitente')
  if (!company.legalName) missing.push('razão social do emitente')
  if (!company.stateRegistration) missing.push('inscrição estadual do emitente')
  if (!company.street || !company.number || !company.neighborhood || !company.city) {
    missing.push('endereço completo do emitente')
  }
  if (!/^\d{8}$/.test(String(company.postalCode || '').replace(/\D/g, ''))) {
    missing.push('CEP do emitente')
  }
  if (!/^\d{7}$/.test(municipalityCode)) missing.push('código IBGE do município do emitente')
  if (uf && municipalityCode.slice(0, 2) !== UF_IBGE_CODES[uf]) {
    missing.push('código IBGE do município incompatível com a UF do emitente')
  }
  if (![1, 2, 3].includes(crt)) missing.push('CRT NFC-e')
  if (!Number.isInteger(series) || series < 1 || series > 999) missing.push('série NFC-e')
  if (!Number.isInteger(number) || number < 1) missing.push('número NFC-e')
  if (!sale.number || !items.length) missing.push('itens de uma venda concluída')
  // Destinatário é opcional na NFC-e; se informado, só o documento (sem endereço).
  if (recipientDocument) {
    if (recipientDocument.length === 11 && !isCpfValid(recipientDocument)) {
      missing.push('CPF válido do consumidor')
    } else if (recipientDocument.length === 14 && !isCnpjValid(recipientDocument)) {
      missing.push('CNPJ válido do consumidor')
    } else if (![11, 14].includes(recipientDocument.length)) {
      missing.push('CPF/CNPJ válido do consumidor')
    }
  }
  if (!payments.length) missing.push('formas de pagamento da venda')
  if (!Number.isFinite(troco) || troco < 0) missing.push('troco válido')
  if (!Number.isFinite(saleTotal) || !Number.isFinite(discount) ||
      Math.abs(roundMoney(totalItems - discount) - roundMoney(saleTotal)) > 0.01) {
    missing.push('totais da venda inconsistentes')
  }
  if (Math.abs(roundMoney(paymentTotal - troco) - roundMoney(saleTotal)) > 0.01) {
    missing.push('pagamentos da venda (descontado o troco) não correspondem ao total')
  }

  const products = []
  let discountAllocated = 0
  items.forEach((item, index) => {
    const lineDiscount = index === items.length - 1
      ? roundMoney(discount - discountAllocated)
      : roundMoney(totalItems ? discount * Number(item.total) / totalItems : 0)
    discountAllocated = roundMoney(discountAllocated + lineDiscount)
    const built = buildNfeProductFromSaleItem(item, index, lineDiscount, crt, false)
    missing.push(...built.missing)
    // C10: producao exige perfil tributario confirmado pelo contador e
    // aplicabilidade do CEST definida, item a item.
    if (environment === 'producao') {
      const rawProfile = item.product?.product_nfe_sales_profiles
      const profile = objectValue(rawProfile) ||
        (Array.isArray(rawProfile) ? objectValue(rawProfile[0]) : null)
      if (!profile?.tax_confirmed_by || !profile?.tax_confirmed_at) {
        missing.push(`${item.name}: perfil tributário confirmado pelo contador (obrigatório em produção)`)
      }
      if (profile?.cest_applicable === null || profile?.cest_applicable === undefined) {
        missing.push(`${item.name}: confirmação da aplicabilidade do CEST (obrigatório em produção)`)
      } else if (profile.cest_applicable && !/^\d{7}$/.test(String(profile.cest || ''))) {
        missing.push(`${item.name}: CEST de 7 dígitos (obrigatório em produção)`)
      }
    }
    if (built.product) {
      if (!String(built.product.cfop).startsWith('5')) {
        missing.push(`${item.name}: CFOP de operação interna (5xxx) para NFC-e`)
      }
      // ICMSUFDest não se aplica à NFC-e (operação interna com consumidor final).
      delete built.product.icmsUfDest
      products.push(built.product)
    }
  })

  const formasPagamento = payments.map(payment => {
    const mapped = NFCE_PAYMENT_CODES[payment.method]
    if (!mapped) {
      missing.push(`forma de pagamento não mapeada: ${String(payment.method)}`)
      return null
    }
    return { ...mapped, valor: Number(payment.amount) }
  }).filter(Boolean)

  if (missing.length) return { valid: false, missing: [...new Set(missing)] }

  const homologationRecipientName =
    'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL'
  let destinatario
  if (recipientDocument) {
    destinatario = {
      ...(recipientDocument.length === 11
        ? { cpf: recipientDocument }
        : { cnpj: recipientDocument }),
      nome: environment === 'homologacao'
        ? homologationRecipientName
        : String(recipient.name || 'CONSUMIDOR'),
      indicadorIE: 9,
    }
  } else if (environment === 'homologacao') {
    // Em homologação a SEFAZ exige o nome padrão quando há destinatário;
    // sem CPF identificado, identifica-se apenas com esse nome.
    destinatario = { nome: homologationRecipientName, indicadorIE: 9 }
  }

  return {
    valid: true,
    cnpj: issuerCnpj,
    uf,
    environment,
    serie: series,
    numero: number,
    nfce: {
      identificacao: {
        naturezaOperacao: String(configuration.naturezaOperacao || 'VENDA AO CONSUMIDOR'),
        tipoOperacao: 1,
        destinoOperacao: 1,
        finalidade: 1,
        consumidorFinal: 1,
        presencaComprador: 1,
        uf,
        municipio: municipalityCode,
        serie: series,
        numero: number,
        dataEmissao: new Date(),
        tipoEmissao: 1,
        tipoImpressao: 4,
        ambiente: tpAmbForEnvironment(environment),
        modelo: '65',
      },
      emitente: {
        cnpj: issuerCnpj,
        razaoSocial: String(company.legalName),
        inscricaoEstadual: String(company.stateRegistration),
        regimeTributario: crt,
        endereco: {
          logradouro: String(company.street),
          numero: String(company.number),
          bairro: String(company.neighborhood),
          codigoMunicipio: municipalityCode,
          municipio: String(company.city),
          uf,
          cep: String(company.postalCode || '').replace(/\D/g, ''),
        },
      },
      ...(destinatario ? { destinatario } : {}),
      produtos: products,
      transporte: { modalidadeFrete: 9 },
      pagamento: {
        pagamentos: formasPagamento,
        ...(troco > 0 ? { troco } : {}),
      },
      informacoesComplementares: `Venda ${String(sale.number)}.`,
    },
  }
}

function validateNfceRequest(body) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const nfce = input.nfce && typeof input.nfce === 'object' && !Array.isArray(input.nfce)
    ? input.nfce
    : {}
  const identification = nfce.identificacao || {}
  const issuer = nfce.emitente || {}
  const environment = normalizeFiscalEnvironment(input.environment)
  const missing = []

  if (!environment) missing.push('ambiente homologacao ou producao')
  const gate = environment
    ? productionGateError(environment, input.productionConfirmed)
    : null
  if (gate) missing.push('confirmação explícita de produção')
  if (identification.modelo !== '65') missing.push('identificacao.modelo 65')
  if (environment && Number(identification.ambiente) !== tpAmbForEnvironment(environment)) {
    missing.push(`identificacao.ambiente ${tpAmbForEnvironment(environment)}`)
  }
  if (Number(identification.tipoImpressao) !== 4) missing.push('identificacao.tipoImpressao 4 (DANFE NFC-e)')
  if (Number(identification.presencaComprador) !== 1) missing.push('identificacao.presencaComprador 1')
  if (Number(identification.consumidorFinal) !== 1) missing.push('identificacao.consumidorFinal 1')
  if (Number(identification.destinoOperacao) !== 1) missing.push('identificacao.destinoOperacao 1')
  if (!Number.isInteger(Number(identification.serie)) || Number(identification.serie) < 1) {
    missing.push('identificacao.serie')
  }
  if (!Number.isInteger(Number(identification.numero)) || Number(identification.numero) < 1) {
    missing.push('identificacao.numero')
  }
  if (!identification.naturezaOperacao) missing.push('identificacao.naturezaOperacao')
  const uf = normalizeUf(identification.uf, null)
  if (!uf) missing.push('identificacao.uf válida')
  if (!issuer.cnpj || !issuer.regimeTributario || !issuer.endereco) {
    missing.push('emitente CNPJ, regime tributario e endereco')
  }
  if (issuer.cnpj && !isCnpjValid(String(issuer.cnpj).replace(/\D/g, ''))) {
    missing.push('emitente.cnpj valido')
  }
  if (uf && issuer.endereco?.uf && normalizeUf(issuer.endereco.uf, null) !== uf) {
    missing.push('UF do emitente igual à UF da operação')
  }
  if (!Array.isArray(nfce.produtos) || nfce.produtos.length === 0) {
    missing.push('produtos')
  } else {
    nfce.produtos.forEach((product, index) => {
      const label = `produtos[${index + 1}]`
      if (!/^\d{8}$/.test(String(product.ncm || ''))) missing.push(`${label}.ncm`)
      if (!/^5\d{3}$/.test(String(product.cfop || ''))) missing.push(`${label}.cfop interno 5xxx`)
      if (!Number.isInteger(Number(product.icms?.origem)) || Number(product.icms?.origem) < 0 ||
          Number(product.icms?.origem) > 8) {
        missing.push(`${label}.icms.origem`)
      }
      if (!product.icms?.cst && !product.icms?.csosn) missing.push(`${label}.icms.cst ou csosn`)
      if (!product.pis?.cst) missing.push(`${label}.pis.cst`)
      if (!product.cofins?.cst) missing.push(`${label}.cofins.cst`)
    })
  }
  if (!Array.isArray(nfce.pagamento?.pagamentos) || nfce.pagamento.pagamentos.length === 0) {
    missing.push('pagamento.pagamentos')
  }

  if (missing.length) {
    return { valid: false, error: 'Dados fiscais da NFC-e incompletos.', missing }
  }
  if (Number(issuer.regimeTributario) !== Number(input.crt)) {
    return {
      valid: false,
      error: 'O regime tributario do XML diverge do CRT salvo na configuracao fiscal.',
    }
  }
  try {
    new DefaultXmlBuilder().build(nfce)
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : 'Dados fiscais invalidos para gerar NFC-e.',
    }
  }
  return {
    valid: true,
    nfce,
    environment,
    uf,
    cnpj: String(issuer.cnpj).replace(/\D/g, ''),
    serie: Number(identification.serie),
    numero: Number(identification.numero),
  }
}

function validateNfceAuthorizationResult(result, { issuerCnpj, series, number, environment } = {}) {
  if (!isNfeAuthorizationStatus(result?.codigoStatus)) {
    return {
      valid: false,
      error: 'A SEFAZ não retornou um cStat de autorização NFC-e conhecido.',
    }
  }
  return validateSefazAuthorizationResult({
    signedXml: result.xmlAssinado,
    authorizedXml: result.xmlProtocolado,
    accessKey: result.chaveAcesso,
    protocol: result.protocolo,
    sefazStatus: result.codigoStatus,
    environment,
    model: '65',
    issuerCnpj,
    series,
    number,
  })
}

function createNfceProvider({
  certificadoBase64,
  certificadoSenha,
  environment,
  uf,
  cscId,
  csc,
  transport,
}) {
  return NFeCore.create({
    pfx: Buffer.from(certificadoBase64, 'base64'),
    senha: certificadoSenha,
    certificate: createForgeNfeCertificateProvider(certificadoBase64, certificadoSenha),
    ambiente: environment,
    uf,
    sincrono: true,
    cIdToken: String(cscId),
    csc,
    qrCodeVersao: 2,
    transport: transport || createVerifiedSefazTransport(),
  })
}

function assertLocalCertificateForIssuer(certificadoBase64, certificadoSenha, cnpj, validateCertificateFn) {
  const certificate = (validateCertificateFn || validateCertificate)(
    certificadoBase64,
    certificadoSenha,
  )
  if (!certificate.valid || !certificate.hasCnpj || !certificate.hasClientAuth) {
    throw new Error('Certificado A1 inválido, sem CNPJ ou sem autenticação TLS de cliente.')
  }
  const certificateCnpj = String(certificate.cnpj || '').replace(/\D/g, '')
  if (!/^\d{14}$/.test(certificateCnpj) ||
      certificateCnpj !== String(cnpj || '').replace(/\D/g, '')) {
    throw new Error('O CNPJ do certificado não corresponde ao emitente da NFC-e.')
  }
  return certificateCnpj
}

async function testNfceConnection({
  certificadoBase64,
  certificadoSenha,
  cnpj,
  uf = 'MA',
  environment,
  productionConfirmed,
  deps = {},
}) {
  const normalizedEnvironment = normalizeFiscalEnvironment(environment)
  if (!normalizedEnvironment) throw new Error('Informe o ambiente da NFC-e: homologacao ou producao.')
  const gate = productionGateError(normalizedEnvironment, productionConfirmed)
  if (gate) throw new Error(gate)
  const normalizedUf = normalizeUf(uf)
  if (!normalizedUf) throw new Error('Informe uma UF válida para a conexão NFC-e.')
  assertLocalCertificateForIssuer(
    certificadoBase64, certificadoSenha, cnpj, deps.validateCertificateFn,
  )
  const provider = deps.providerFactory
    ? deps.providerFactory({ environment: normalizedEnvironment, uf: normalizedUf })
    : createNfceProvider({
      certificadoBase64,
      certificadoSenha,
      environment: normalizedEnvironment,
      uf: normalizedUf,
      cscId: deps.cscId || '1',
      csc: deps.csc || 'status-only',
    })
  const result = await provider.statusServico({ modelo: '65' })
  let endpoint = null
  try {
    endpoint = getSefazUrl(normalizedUf, normalizedEnvironment, 'NFCeStatusServico')
  } catch {
    endpoint = null
  }
  return {
    success: isNfeStatusServiceAvailable(result),
    status: result.cStat,
    message: result.xMotivo,
    model: '65',
    environment: normalizedEnvironment,
    uf: normalizedUf,
    endpoint,
  }
}

async function emitNfce({
  nfce,
  documentId,
  environment,
  productionConfirmed,
  uf,
  cscId,
  csc,
  certificadoBase64,
  certificadoSenha,
  cnpj,
  deps = {},
}) {
  const normalizedEnvironment = normalizeFiscalEnvironment(environment)
  if (!normalizedEnvironment) throw new Error('Informe o ambiente da NFC-e: homologacao ou producao.')
  const gate = productionGateError(normalizedEnvironment, productionConfirmed)
  if (gate) throw new Error(gate)
  const normalizedUf = normalizeUf(uf || nfce?.identificacao?.uf)
  if (!normalizedUf) throw new Error('Informe uma UF válida para a emissão NFC-e.')
  if (!nfce || !certificadoBase64 || !certificadoSenha) {
    throw new Error('NFC-e exige XML de venda e certificado A1 configurado localmente.')
  }
  if (!/^\d+$/.test(String(cscId || '').trim()) ||
      typeof csc !== 'string' || csc.trim().length < 8) {
    throw new Error('Configure o CSC e o identificador do CSC neste computador antes de emitir NFC-e.')
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(documentId || ''))) {
    throw new Error('Reserve uma numeração NFC-e antes de transmitir.')
  }
  const certificateCnpj = assertLocalCertificateForIssuer(
    certificadoBase64, certificadoSenha, cnpj, deps.validateCertificateFn,
  )

  const xml = new DefaultXmlBuilder().build(nfce)
  const transport = deps.transportFactory
    ? deps.transportFactory()
    : createVerifiedSefazTransport()
  const verify = deps.verifySignedXmlFn ||
    (input => nfeSignatureDiagnostic.verifyNfeSignatureDiagnostic(input))
  const transportState = installAuthorizationTransportInterceptor(transport, {
    modelLabel: 'NFC-e',
    requireQrCode: true,
    verifySignedXml: signedXml => verify({
      signedXml,
      expectedCnpj: certificateCnpj,
      expectedEnvironment: normalizedEnvironment,
      expectedModel: '65',
      expectedUfCode: UF_IBGE_CODES[normalizedUf],
      expectedSeries: nfce.identificacao.serie,
      expectedNumber: nfce.identificacao.numero,
    }),
    onSignedXml: deps.onSignedXml || null,
  })
  const signedXmlOf = () => transportState.signedXml
  const provider = deps.providerFactory
    ? deps.providerFactory({
      environment: normalizedEnvironment,
      uf: normalizedUf,
      cscId,
      csc,
      transport,
    })
    : NFeCore.create({
      pfx: Buffer.from(certificadoBase64, 'base64'),
      senha: certificadoSenha,
      certificate: createForgeNfeCertificateProvider(certificadoBase64, certificadoSenha),
      ambiente: normalizedEnvironment,
      uf: normalizedUf,
      sincrono: true,
      cIdToken: String(cscId),
      csc,
      qrCodeVersao: 2,
      xmlBuilder: { build: () => xml },
      transport,
    })

  let serviceStatus
  try {
    serviceStatus = await provider.statusServico({ modelo: '65' })
  } catch (error) {
    return {
      success: false,
      status: 'sefaz_unavailable',
      model: '65',
      environment: normalizedEnvironment,
      sefazStatus: null,
      message: error instanceof Error ? error.message : 'Serviço NFC-e da SEFAZ indisponível.',
      numberMayHaveBeenConsumed: false,
    }
  }
  if (!isNfeStatusServiceAvailable(serviceStatus)) {
    return {
      success: false,
      status: 'sefaz_unavailable',
      model: '65',
      environment: normalizedEnvironment,
      sefazStatus: serviceStatus.cStat,
      message: serviceStatus.xMotivo,
      numberMayHaveBeenConsumed: false,
    }
  }

  let result
  try {
    result = await provider.transmitir(nfce)
  } catch (error) {
    const accessKey = signedXmlOf().match(/Id="NFe(\d{44})"/)?.[1] || null
    const cStat = /^\d{3}$/.test(String(error?.cStat || '')) ? String(error.cStat) : null
    // cStat 150 (autorizada fora de prazo) e denegações chegam como exceção na
    // biblioteca: nunca retransmitir; consultar a situação pela chave.
    if (cStat === '150') {
      return {
        success: false,
        status: 'transmission_error',
        model: '65',
        environment: normalizedEnvironment,
        sefazStatus: cStat,
        error: 'A SEFAZ indicou autorização fora de prazo (cStat 150). Consulte a situação pela chave antes de qualquer nova tentativa; não retransmita.',
        accessKey,
        signedXml: signedXmlOf() || null,
        qrCode: extractQrCodeFromSignedXml(signedXmlOf()),
        numberMayHaveBeenConsumed: true,
      }
    }
    if (cStat && NFCE_DENIAL_STATUSES.has(cStat)) {
      return {
        success: false,
        status: 'denied',
        model: '65',
        environment: normalizedEnvironment,
        sefazStatus: cStat,
        error: error instanceof Error ? error.message : 'NFC-e denegada pela SEFAZ.',
        accessKey,
        signedXml: signedXmlOf() || null,
        qrCode: extractQrCodeFromSignedXml(signedXmlOf()),
        numberMayHaveBeenConsumed: true,
      }
    }
    const rejected = error?.name === 'SefazRejectError' && Boolean(cStat)
    return {
      success: false,
      status: rejected
        ? 'rejected'
        : transportState.authorizationAttempted ? 'transmission_error' : 'not_transmitted',
      model: '65',
      environment: normalizedEnvironment,
      sefazStatus: cStat,
      error: error instanceof Error ? error.message : 'A resposta da SEFAZ não pôde ser confirmada.',
      accessKey,
      signedXml: signedXmlOf() || null,
      qrCode: extractQrCodeFromSignedXml(signedXmlOf()),
      numberMayHaveBeenConsumed: rejected ? false : transportState.authorizationAttempted,
    }
  }

  if (!result.autorizada && result.recibo) {
    // Envio síncrono não deveria gerar recibo; se gerar, não retransmitir.
    return {
      success: false,
      status: 'transmission_error',
      model: '65',
      environment: normalizedEnvironment,
      sefazStatus: result.codigoStatus,
      error: `A SEFAZ recebeu o lote (recibo ${result.recibo}) sem confirmar a autorização. Consulte a situação antes de tentar novamente; a numeração pode ter sido consumida.`,
      accessKey: result.chaveAcesso || null,
      signedXml: result.xmlAssinado || signedXmlOf() || null,
      qrCode: extractQrCodeFromSignedXml(result.xmlAssinado || signedXmlOf()),
      receipt: result.recibo,
      numberMayHaveBeenConsumed: true,
    }
  }

  try {
    const validateAuthorization = deps.validateAuthorizationFn || validateNfceAuthorizationResult
    const authorization = validateAuthorization(result, {
      issuerCnpj: cnpj,
      series: nfce.identificacao.serie,
      number: nfce.identificacao.numero,
      environment: normalizedEnvironment,
    })
    if (!authorization.valid) {
      const authorizationStatus = isNfeAuthorizationStatus(result.codigoStatus)
      return {
        success: false,
        status: authorizationStatus ? 'transmission_error' : 'not_authorized',
        model: '65',
        environment: normalizedEnvironment,
        sefazStatus: result.codigoStatus,
        error: authorizationStatus
          ? `A SEFAZ indicou possível autorização, mas a resposta não pôde ser validada: ${authorization.error} Consulte a situação antes de retransmitir.`
          : authorization.error,
        accessKey: result.chaveAcesso,
        signedXml: result.xmlAssinado,
        qrCode: extractQrCodeFromSignedXml(result.xmlAssinado),
        ...(authorizationStatus ? { numberMayHaveBeenConsumed: true } : {}),
      }
    }

    const qrCode = extractQrCodeFromSignedXml(result.xmlAssinado)
    if (!qrCode) {
      return {
        success: false,
        status: 'transmission_error',
        model: '65',
        environment: normalizedEnvironment,
        sefazStatus: result.codigoStatus,
        error: 'A NFC-e foi autorizada, mas o QR Code não foi encontrado no XML assinado. Consulte a situação antes de retransmitir.',
        accessKey: result.chaveAcesso,
        signedXml: result.xmlAssinado,
        numberMayHaveBeenConsumed: true,
      }
    }
    const danfe = deps.danfeFn
      ? await deps.danfeFn(result.xmlProtocolado)
      : await new GerarCupomUseCase().execute(result.xmlProtocolado)
    const authorizationAttestation = createFiscalAuthorizationAttestation({
      documentId,
      documentType: 'nfce',
      environment: normalizedEnvironment,
      accessKey: result.chaveAcesso,
      protocol: result.protocolo,
      sefazStatus: result.codigoStatus,
      authorizedAt: result.dataAutorizacao?.toISOString() || null,
      signedXml: result.xmlAssinado,
      authorizedXml: result.xmlProtocolado,
      danfe,
      qrCode,
      privateKeyPem: deps.privateKeyPem ||
        privateKeyFromPfx(certificadoBase64, certificadoSenha),
      certificateChain: deps.certificateChain ||
        certificateChainFromPfx(certificadoBase64, certificadoSenha),
    })
    return {
      success: true,
      status: 'authorized',
      model: '65',
      environment: normalizedEnvironment,
      uf: normalizedUf,
      sefazStatus: result.codigoStatus,
      message: result.motivo,
      accessKey: result.chaveAcesso,
      protocol: result.protocolo,
      authorizedAt: result.dataAutorizacao?.toISOString() || null,
      signedXml: result.xmlAssinado,
      authorizedXml: result.xmlProtocolado,
      qrCode,
      danfeBase64: danfe.toString('base64'),
      authorizationAttestation,
    }
  } catch (error) {
    const failure = buildNfePostTransmissionFailure(error, result, signedXmlOf())
    return { ...failure, model: '65', environment: normalizedEnvironment }
  }
}

async function consultNfce({
  certificadoBase64,
  certificadoSenha,
  accessKey,
  signedXml,
  documentId,
  environment,
  productionConfirmed,
  uf,
  cscId,
  csc,
  deps = {},
}) {
  const normalizedEnvironment = normalizeFiscalEnvironment(environment)
  if (!normalizedEnvironment) throw new Error('Informe o ambiente da NFC-e: homologacao ou producao.')
  const gate = productionGateError(normalizedEnvironment, productionConfirmed)
  if (gate) throw new Error(gate)
  if (!/^\d{44}$/.test(String(accessKey || '')) || accessKey.slice(20, 22) !== '65' || !signedXml) {
    throw new Error('Consulta NFC-e exige chave de acesso modelo 65 e XML assinado armazenado.')
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(documentId || ''))) {
    throw new Error('Documento NFC-e reservado inválido para consulta.')
  }
  const normalizedUf = normalizeUf(uf) ||
    Object.keys(UF_IBGE_CODES).find(code => UF_IBGE_CODES[code] === accessKey.slice(0, 2))
  if (!normalizedUf) throw new Error('UF da chave de acesso NFC-e não reconhecida.')
  const certificateCnpj = assertLocalCertificateForIssuer(
    certificadoBase64, certificadoSenha, accessKey.slice(6, 20), deps.validateCertificateFn,
  )
  const provider = deps.providerFactory
    ? deps.providerFactory({ environment: normalizedEnvironment, uf: normalizedUf, cscId, csc })
    : createNfceProvider({
      certificadoBase64,
      certificadoSenha,
      environment: normalizedEnvironment,
      uf: normalizedUf,
      cscId: cscId || '1',
      csc: csc || 'consult-only',
    })
  const result = await provider.consultarProtocolo(accessKey, signedXml)
  if (!isNfeAuthorizationStatus(result.codigoStatus) ||
      !result.xmlProtocolado ||
      !isValidNfeAuthorizationProtocol(result.protocolo)) {
    const denied = NFCE_DENIAL_STATUSES.has(String(result.codigoStatus || ''))
    return {
      success: false,
      status: denied ? 'denied' : 'transmission_error',
      model: '65',
      environment: normalizedEnvironment,
      sefazStatus: result.codigoStatus,
      message: isNfeAuthorizationStatus(result.codigoStatus)
        ? 'A SEFAZ indicou possível autorização, mas não retornou protocolo e XML completos. Mantenha a nota pendente e consulte novamente; não retransmita.'
        : `${result.motivo || 'A consulta não confirmou uma autorização.'} O resultado permanece pendente; consulte novamente antes de retransmitir.`,
      accessKey,
      signedXml,
      qrCode: extractQrCodeFromSignedXml(signedXml),
      numberMayHaveBeenConsumed: true,
    }
  }
  const validateAuthorization = deps.validateAuthorizationFn || validateNfceAuthorizationResult
  const authorization = validateAuthorization({
    xmlAssinado: signedXml,
    xmlProtocolado: result.xmlProtocolado,
    chaveAcesso: accessKey,
    protocolo: result.protocolo,
    codigoStatus: result.codigoStatus,
  }, {
    issuerCnpj: certificateCnpj,
    series: Number(accessKey.slice(22, 25)),
    number: Number(accessKey.slice(25, 34)),
    environment: normalizedEnvironment,
  })
  if (!authorization.valid) throw new Error(authorization.error)
  const qrCode = extractQrCodeFromSignedXml(signedXml)
  const danfe = deps.danfeFn
    ? await deps.danfeFn(result.xmlProtocolado)
    : await new GerarCupomUseCase().execute(result.xmlProtocolado)
  const authorizationAttestation = createFiscalAuthorizationAttestation({
    documentId,
    documentType: 'nfce',
    environment: normalizedEnvironment,
    accessKey,
    protocol: result.protocolo,
    sefazStatus: result.codigoStatus,
    authorizedAt: result.dataAutorizacao?.toISOString() || null,
    signedXml,
    authorizedXml: result.xmlProtocolado,
    danfe,
    qrCode,
    privateKeyPem: deps.privateKeyPem ||
      privateKeyFromPfx(certificadoBase64, certificadoSenha),
    certificateChain: deps.certificateChain ||
      certificateChainFromPfx(certificadoBase64, certificadoSenha),
  })
  return {
    success: true,
    status: 'authorized',
    model: '65',
    environment: normalizedEnvironment,
    uf: normalizedUf,
    sefazStatus: result.codigoStatus,
    message: result.motivo,
    accessKey,
    protocol: result.protocolo,
    authorizedAt: result.dataAutorizacao?.toISOString() || null,
    signedXml,
    authorizedXml: result.xmlProtocolado,
    qrCode,
    danfeBase64: danfe.toString('base64'),
    authorizationAttestation,
  }
}


module.exports = {
  validateCertificateMetadata,
  validateNfceConnectionRequest,
  buildNfcePayload,
  validateNfceRequest,
  validateNfceAuthorizationResult,
  testNfceConnection,
  emitNfce,
  consultNfce,
  extractQrCodeFromSignedXml,
  normalizeFiscalEnvironment,
  normalizeUf,
  productionGateError,
  UF_IBGE_CODES,
  NFCE_DENIAL_STATUSES,
  validateNfeConnectionRequest,
  validateNfeDistributionRequest,
  buildNfeHomologationPayload,
  validateNfeHomologationRequest,
  isNfeAuthorizationStatus,
  isValidNfeAuthorizationProtocol,
  emitNfeHomologation,
  consultNfeHomologation,
  testNfeHomologationConnection,
  classifyNfeConnectionError,
  isNfeStatusServiceAvailable,
  buildNfeConnectionDiagnostic,
  NFE_MA_HOMOLOGATION_STATUS_ENDPOINT,
  createNfeDistributionProvider,
  manifestIncomingNfe,
  generateDanfePdf,
  dfeEntry,
  validateCertificate,
  createVerifiedSefazTransport,
  installAuthorizationTransportInterceptor,
  createForgeNfeCertificateProvider,
  validateSefazAuthorizationResult,
  buildNfePostTransmissionFailure,
  resolveNfeReceiptResult,
  validateNfeAuthorizationResult,
  createNfeAuthorizationAttestation,
  createFiscalAuthorizationAttestation,
  createNfeSignatureDiagnostic: nfeSignatureDiagnostic.createNfeSignatureDiagnostic,
  getNfeSchemaFileNames: nfeSignatureDiagnostic.getNfeSchemaFileNames,
  signNfeXmlDiagnostic: nfeSignatureDiagnostic.signNfeXmlDiagnostic,
  testLocalCertificateSignature: nfeSignatureDiagnostic.testLocalCertificateSignature,
  verifyNfeSignatureDiagnostic: nfeSignatureDiagnostic.verifyNfeSignatureDiagnostic,
  createFiscalProvider,
}
