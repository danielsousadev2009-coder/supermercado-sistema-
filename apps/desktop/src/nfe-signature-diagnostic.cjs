'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash, createSign, createVerify } = require('node:crypto')
const forge = require('node-forge')
const { validateCertificate, isCnpjValid } = require('@adatechnology/fiscal-provider')
const {
  DefaultXmlBuilder,
  DefaultXmlSigner,
  verificarAssinatura,
} = require('@brasil-fiscal/nfe')
const { validateXML } = require('xmllint-wasm')

const MAX_XML_BYTES = 5 * 1024 * 1024
let schemaBundle

function xmlElement(xml, name) {
  return new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?</${name}>`).exec(xml)?.[0] || null
}

function xmlValue(xml, name) {
  return new RegExp(`<${name}\\b[^>]*>([^<]*)</${name}>`).exec(xml)?.[1]?.trim() || null
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function loadNfeSchemaBundle() {
  if (schemaBundle) return schemaBundle

  const schemaPath = path.join(
    __dirname,
    'nfe-schemas',
    'PL_010i_v1.02',
    'NFe',
    'nfe_v4.00.xsd',
  )
  const schemaDirectory = path.dirname(schemaPath)
  const mainFileName = path.basename(schemaPath)
  const files = new Map()

  function loadSchema(relativePath) {
    const absolutePath = path.resolve(schemaDirectory, relativePath)
    const resolvedPath = path.relative(schemaDirectory, absolutePath)
    if (resolvedPath.startsWith('..') || path.isAbsolute(resolvedPath)) {
      throw new Error('O esquema NF-e referencia um arquivo fora do pacote local.')
    }
    if (files.has(resolvedPath)) return

    const contents = fs.readFileSync(absolutePath, 'utf8')
    files.set(resolvedPath, contents)
    for (const match of contents.matchAll(/schemaLocation\s*=\s*["']([^"']+)["']/g)) {
      const location = match[1]
      if (/^(?:https?:)?\/\//i.test(location)) {
        throw new Error('O esquema NF-e não pode buscar dependências pela rede.')
      }
      loadSchema(path.join(path.dirname(resolvedPath), location))
    }
  }

  loadSchema(mainFileName)
  schemaBundle = {
    schema: [{
      fileName: mainFileName,
      contents: files.get(mainFileName),
    }],
    preload: [...files]
      .filter(([fileName]) => fileName !== mainFileName)
      .map(([fileName, contents]) => ({
        fileName: fileName.split(path.sep).join('/'),
        contents,
      })),
  }
  return schemaBundle
}

async function validateNfeXmlSchema(xml) {
  const bundle = loadNfeSchemaBundle()
  const result = await validateXML({
    xml: [{ fileName: 'nfe-diagnostic.xml', contents: xml }],
    schema: bundle.schema,
    preload: bundle.preload,
  })
  return {
    valid: result.valid,
    errors: result.errors.slice(0, 8).map(error => error.message.slice(0, 500)),
  }
}

function getNfeSchemaFileNames() {
  const bundle = loadNfeSchemaBundle()
  return [
    bundle.schema[0].fileName,
    ...bundle.preload.map(file => file.fileName),
  ]
}

function failVerification(steps, stage, message) {
  return {
    valid: false,
    error: message,
    steps: [...steps, { stage, status: 'failed', message }],
  }
}

async function verifyNfeSignatureDiagnostic({
  signedXml,
  expectedSha256,
  expectedCnpj,
  expectedEnvironment = 'homologacao',
  expectedModel = '55',
  expectedUfCode = '21',
  expectedSeries,
  expectedNumber,
  expectedCertificateSha256,
} = {}) {
  const steps = []
  if (typeof signedXml !== 'string' || Buffer.byteLength(signedXml, 'utf8') > MAX_XML_BYTES) {
    return failVerification(steps, 'XML de diagnóstico', 'XML ausente ou excede o limite de 5 MB.')
  }

  const fileSha256 = sha256(signedXml)
  if (expectedSha256 && !/^[a-f0-9]{64}$/i.test(expectedSha256)) {
    return failVerification(steps, 'Integridade do arquivo', 'Hash SHA-256 esperado inválido.')
  }
  if (expectedSha256 && fileSha256 !== expectedSha256.toLowerCase()) {
    return failVerification(steps, 'Integridade do arquivo', 'O arquivo XML foi alterado após a gravação.')
  }

  let schemaResult
  try {
    schemaResult = await validateNfeXmlSchema(signedXml)
  } catch (error) {
    return failVerification(
      steps,
      'Validação XSD NF-e 4.00',
      error instanceof Error ? error.message : 'Não foi possível validar o XML localmente.',
    )
  }
  if (!schemaResult.valid) {
    const details = schemaResult.errors.join(' | ')
    return failVerification(
      steps,
      'Validação XSD NF-e 4.00',
      details || 'O XML não corresponde ao esquema NF-e 4.00.',
    )
  }
  steps.push({
    stage: 'Validação XSD NF-e 4.00',
    status: 'passed',
    message: 'XML válido contra o esquema NF-e 4.00 incluído no aplicativo.',
  })

  const rootMatch = /<(?!\?)([A-Za-z_][\w.-]*)\b[^>]*>/.exec(signedXml)
  if (rootMatch?.[1] !== 'NFe' || /<(?:nfeProc|protNFe)\b/.test(signedXml)) {
    return failVerification(steps, 'Documento não autorizado', 'O artefato deve conter apenas uma NF-e não protocolada.')
  }

  const signature = verificarAssinatura(signedXml)
  if (!signature.valida) {
    return failVerification(
      steps,
      'Verificação criptográfica da assinatura',
      signature.motivo || 'A assinatura XMLDSig não é válida.',
    )
  }
  const now = Date.now()
  const validFrom = signature.certificado?.validoDe?.getTime()
  const validUntil = signature.certificado?.validoAte?.getTime()
  if (!Number.isFinite(validFrom) || !Number.isFinite(validUntil) || validFrom > now || validUntil < now) {
    return failVerification(
      steps,
      'Verificação criptográfica da assinatura',
      'O certificado embutido está fora do período de validade.',
    )
  }
  steps.push({
    stage: 'Verificação criptográfica da assinatura',
    status: 'passed',
    message: 'Digest e SignatureValue conferem com o certificado embutido.',
  })

  const nfeXml = xmlElement(signedXml, 'NFe')
  const infoXml = xmlElement(nfeXml || '', 'infNFe')
  const issuerXml = xmlElement(infoXml || '', 'emit')
  const identificationXml = xmlElement(infoXml || '', 'ide')
  const accessKey = infoXml?.match(/\bId="NFe(\d{44})"/)?.[1] || ''
  const cnpj = String(expectedCnpj || '').replace(/\D/g, '')
  const keySeries = Number(accessKey.slice(22, 25))
  const keyNumber = Number(accessKey.slice(25, 34))
  const series = Number(xmlValue(identificationXml || '', 'serie'))
  const number = Number(xmlValue(identificationXml || '', 'nNF'))
  const issueMonth = /^(\d{4})-(\d{2})/.exec(xmlValue(identificationXml || '', 'dhEmi') || '')
  const embeddedCertificate = /<X509Certificate>([\s\S]*?)<\/X509Certificate>/
    .exec(signedXml)?.[1]?.replace(/\s/g, '') || ''
  const certificateDer = Buffer.from(embeddedCertificate, 'base64')
  const certificateSha256 = certificateDer.length ? sha256(certificateDer) : ''

  const expectedTpAmb = expectedEnvironment === 'producao' ? '1'
    : expectedEnvironment === 'homologacao' ? '2' : null
  if (
    !expectedTpAmb ||
    !['55', '65'].includes(String(expectedModel)) ||
    !/^\d{2}$/.test(String(expectedUfCode || '')) ||
    !isCnpjValid(cnpj) ||
    !/^\d{44}$/.test(accessKey) ||
    !validNfeAccessKeyCheckDigit(accessKey) ||
    accessKey.slice(0, 2) !== String(expectedUfCode) ||
    !issueMonth ||
    accessKey.slice(2, 6) !== `${issueMonth[1].slice(-2)}${issueMonth[2]}` ||
    accessKey.slice(6, 20) !== cnpj ||
    accessKey.slice(20, 22) !== String(expectedModel) ||
    keySeries !== series ||
    keyNumber !== number ||
    xmlValue(identificationXml || '', 'tpAmb') !== expectedTpAmb ||
    xmlValue(identificationXml || '', 'mod') !== String(expectedModel) ||
    xmlValue(identificationXml || '', 'cUF') !== String(expectedUfCode) ||
    xmlValue(identificationXml || '', 'tpEmis') !== accessKey.slice(34, 35) ||
    xmlValue(identificationXml || '', 'cNF') !== accessKey.slice(35, 43) ||
    xmlValue(identificationXml || '', 'cDV') !== accessKey.slice(43) ||
    String(xmlValue(issuerXml || '', 'CNPJ') || '').replace(/\D/g, '') !== cnpj ||
    (expectedSeries !== undefined && Number(expectedSeries) !== series) ||
    (expectedNumber !== undefined && Number(expectedNumber) !== number) ||
    (signature.certificado.documento &&
      String(signature.certificado.documento).replace(/\D/g, '') !== cnpj) ||
    !certificateSha256 ||
    (expectedCertificateSha256 && certificateSha256 !== expectedCertificateSha256.toLowerCase())
  ) {
    return failVerification(
      steps,
      'Chave de acesso, emitente e ambiente',
      'Chave, CNPJ do emitente, certificado, modelo ou ambiente não correspondem.',
    )
  }
  steps.push({
    stage: 'Chave de acesso, emitente e ambiente',
    status: 'passed',
    message: `Modelo ${expectedModel}, UF, CNPJ, número, chave e ambiente ${expectedEnvironment} conferem.`, 
  })
  steps.push({
    stage: 'Integridade do XML',
    status: 'passed',
    message: 'SHA-256 do arquivo conferido.',
  })

  return {
    valid: true,
    accessKey,
    cnpj,
    environment: expectedEnvironment,
    model: String(expectedModel),
    series,
    number,
    sha256: fileSha256,
    certificateSha256,
    signatureDigest: signature.digestValue,
    steps,
  }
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

function extractSignerMaterial(certificateBase64, password) {
  const pfxAsn1 = forge.asn1.fromDer(forge.util.decode64(certificateBase64))
  const p12 = forge.pkcs12.pkcs12FromAsn1(pfxAsn1, password)
  const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })
  const key = keyBags[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0]?.key
  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })
  const certificate = certBags[forge.pki.oids.certBag]?.[0]?.cert
  if (!key || !certificate || !key.n || !certificate.publicKey?.n) {
    throw new Error('O certificado A1 não contém uma chave RSA e certificado compatíveis para assinatura.')
  }
  if (key.n.compareTo(certificate.publicKey.n) !== 0 ||
      key.e.compareTo(certificate.publicKey.e) !== 0) {
    throw new Error('A chave privada e o certificado público do A1 não correspondem.')
  }

  const certificatePem = forge.pki.certificateToPem(certificate)
  const certificateDer = Buffer.from(
    forge.asn1.toDer(forge.pki.certificateToAsn1(certificate)).getBytes(),
    'binary',
  )
  return {
    privateKey: forge.pki.privateKeyToPem(key),
    certPem: certificatePem,
    certificateSha256: sha256(certificateDer),
  }
}

function testLocalCertificateSignature({ certificateBase64, certificatePassword } = {}) {
  if (typeof certificateBase64 !== 'string' || !certificateBase64 ||
      typeof certificatePassword !== 'string' || !certificatePassword) {
    return {
      success: false,
      error: 'Certificado A1 local ou senha ausente.',
    }
  }

  try {
    const signerMaterial = extractSignerMaterial(certificateBase64, certificatePassword)
    const challenge = Buffer.from('Zenira local A1 signing self-test v1', 'utf8')
    const signer = createSign('RSA-SHA256')
    signer.update(challenge)
    signer.end()
    const signature = signer.sign(signerMaterial.privateKey)
    const verifier = createVerify('RSA-SHA256')
    verifier.update(challenge)
    verifier.end()
    if (!verifier.verify(signerMaterial.certPem, signature)) {
      return {
        success: false,
        error: 'A assinatura local não corresponde à chave pública do certificado.',
      }
    }
    return {
      success: true,
      algorithm: 'RSA-SHA256',
      challengeSha256: sha256(challenge),
    }
  } catch {
    return {
      success: false,
      error: 'Não foi possível acessar a chave privada do A1 para assinar localmente.',
    }
  }
}

async function signNfeXmlDiagnostic({
  nfe,
  expectedCnpj,
  environment = 'homologacao',
  signerMaterial,
} = {}) {
  const steps = []
  const fail = (stage, message) => ({
    success: false,
    status: 'diagnostic_failed',
    error: message,
    steps: [...steps, { stage, status: 'failed', message }],
  })

  if (
    environment !== 'homologacao' ||
    nfe?.identificacao?.modelo !== '55' ||
    Number(nfe?.identificacao?.ambiente) !== 2 ||
    !isCnpjValid(String(expectedCnpj || '').replace(/\D/g, '')) ||
    !nfe?.emitente?.cnpj ||
    String(nfe.emitente.cnpj).replace(/\D/g, '') !== String(expectedCnpj).replace(/\D/g, '')
  ) {
    return fail('Pré-validação NF-e 55', 'O diagnóstico aceita somente NF-e modelo 55 em homologação e CNPJ correspondente.')
  }
  steps.push({
    stage: 'Pré-validação NF-e 55',
    status: 'passed',
    message: 'Modelo, ambiente e CNPJ do emitente conferidos.',
  })

  let unsignedXml
  try {
    unsignedXml = new DefaultXmlBuilder().build(nfe)
  } catch (error) {
    return fail('Geração do XML', error instanceof Error ? error.message : 'Não foi possível gerar o XML NF-e.')
  }
  steps.push({
    stage: 'Geração do XML',
    status: 'passed',
    message: 'XML NF-e 55 gerado localmente; nenhum documento foi reservado.',
  })

  if (!signerMaterial?.privateKey || !signerMaterial?.certPem || !signerMaterial?.certificateSha256) {
    return fail('Certificado A1 local', 'Material de assinatura local ausente ou inválido.')
  }
  let signedXml
  try {
    signedXml = new DefaultXmlSigner().sign(unsignedXml, {
      privateKey: signerMaterial.privateKey,
      certPem: signerMaterial.certPem,
    })
  } catch (error) {
    return fail('Assinatura digital', error instanceof Error ? error.message : 'Não foi possível assinar o XML.')
  }
  steps.push({
    stage: 'Assinatura digital',
    status: 'passed',
    message: 'Assinatura XMLDSig criada localmente com o certificado configurado.',
  })

  const verified = await verifyNfeSignatureDiagnostic({
    signedXml,
    expectedCnpj,
    expectedEnvironment: environment,
    expectedSeries: nfe.identificacao.serie,
    expectedNumber: nfe.identificacao.numero,
    expectedCertificateSha256: signerMaterial.certificateSha256,
  })
  steps.push(...verified.steps)
  if (!verified.valid) {
    return {
      success: false,
      status: 'diagnostic_failed',
      error: verified.error,
      steps,
    }
  }
  return {
    success: true,
    status: 'signed_diagnostic',
    transmitted: false,
    numberReserved: false,
    authorizationStateChanged: false,
    signedXml,
    accessKey: verified.accessKey,
    cnpj: verified.cnpj,
    environment: verified.environment,
    series: verified.series,
    number: verified.number,
    sha256: verified.sha256,
    certificateSha256: verified.certificateSha256,
    steps,
  }
}

async function createNfeSignatureDiagnostic({
  nfe,
  expectedCnpj,
  environment = 'homologacao',
  certificateBase64,
  certificatePassword,
} = {}) {
  const normalizedCnpj = String(expectedCnpj || '').replace(/\D/g, '')
  if (environment !== 'homologacao') {
    return {
      success: false,
      status: 'diagnostic_failed',
      error: 'O diagnóstico local está restrito à homologação.',
      steps: [{ stage: 'Ambiente', status: 'failed', message: 'Somente homologação é permitida.' }],
    }
  }
  if (typeof certificateBase64 !== 'string' || !certificateBase64 ||
      typeof certificatePassword !== 'string' || !certificatePassword) {
    return {
      success: false,
      status: 'diagnostic_failed',
      error: 'Configure o certificado A1 local antes do diagnóstico.',
      steps: [{ stage: 'Certificado A1 local', status: 'failed', message: 'Certificado A1 ou senha local ausente.' }],
    }
  }

  let certificate
  try {
    certificate = validateCertificate(certificateBase64, certificatePassword)
  } catch {
    return {
      success: false,
      status: 'diagnostic_failed',
      error: 'Não foi possível abrir o certificado A1 local.',
      steps: [{ stage: 'Certificado A1 local', status: 'failed', message: 'Arquivo ou senha do A1 inválidos.' }],
    }
  }
  if (!certificate.valid || !certificate.hasCnpj || !isCnpjValid(normalizedCnpj)) {
    return {
      success: false,
      status: 'diagnostic_failed',
      error: 'O certificado A1 local é inválido ou não contém um CNPJ válido.',
      steps: [{ stage: 'Certificado A1 local', status: 'failed', message: 'Validade, uso de assinatura ou CNPJ do certificado inválido.' }],
    }
  }
  if (String(certificate.cnpj || '').replace(/\D/g, '') !== normalizedCnpj) {
    return {
      success: false,
      status: 'diagnostic_failed',
      error: 'O CNPJ do certificado A1 não corresponde ao emitente da NF-e.',
      steps: [{ stage: 'Certificado A1 local', status: 'failed', message: 'CNPJ do A1 diferente do CNPJ do emitente.' }],
    }
  }

  let signerMaterial
  try {
    signerMaterial = extractSignerMaterial(certificateBase64, certificatePassword)
  } catch (error) {
    return {
      success: false,
      status: 'diagnostic_failed',
      error: error instanceof Error ? error.message : 'Não foi possível preparar o certificado A1 local.',
      steps: [{ stage: 'Certificado A1 local', status: 'failed', message: 'Chave privada e certificado público não puderam ser preparados.' }],
    }
  }

  const result = await signNfeXmlDiagnostic({
    nfe,
    expectedCnpj: normalizedCnpj,
    environment,
    signerMaterial,
  })
  result.steps.unshift({
    stage: 'Certificado A1 local',
    status: 'passed',
    message: 'A1 válido, dentro da validade e vinculado ao CNPJ do emitente.',
  })
  return result
}

module.exports = {
  createNfeSignatureDiagnostic,
  getNfeSchemaFileNames,
  signNfeXmlDiagnostic,
  testLocalCertificateSignature,
  verifyNfeSignatureDiagnostic,
}
