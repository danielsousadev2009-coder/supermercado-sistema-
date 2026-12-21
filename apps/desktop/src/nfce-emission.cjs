const fiscal = require('./fiscal.cjs')
const { DefaultXmlBuilder, GerarCupomUseCase, NFeCore } = require('@brasil-fiscal/nfe')
const { validateNfeXmlSchema } = require('./nfe-signature-diagnostic.cjs')

const HOMOLOGATION_ENVIRONMENT = 'homologacao'
const PRODUCTION_ENVIRONMENT = 'producao'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function isSupportedEnvironment(environment) {
  return environment === HOMOLOGATION_ENVIRONMENT || environment === PRODUCTION_ENVIRONMENT
}

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function validateLocalCertificate(certificate, issuerCnpj) {
  const certificateBase64 = String(certificate?.certificateBase64 || '')
  const password = String(certificate?.password || '')
  const validation = fiscal.validateCertificate(certificateBase64, password)
  const certificateCnpj = String(validation.cnpj || '').replace(/\D/g, '')
  const expectedCnpj = String(issuerCnpj || '').replace(/\D/g, '')
  if (!validation.valid || !validation.hasCnpj || !validation.hasClientAuth ||
      !/^\d{14}$/.test(certificateCnpj) || certificateCnpj !== expectedCnpj) {
    throw new Error('O certificado A1 local deve ser válido, ter autenticação TLS e corresponder ao CNPJ do emitente.')
  }
  return { certificateBase64, password, certificateCnpj }
}

function createProvider(certificateBase64, password, uf, environment, csc, { requireCsc = false } = {}) {
  const cscId = String(csc?.cscId || '').trim()
  const cscCode = String(csc?.csc || '').trim()
  if (requireCsc && (!/^\d+$/.test(cscId) || cscCode.length < 8)) {
    throw new Error('Configure o CSC ID e o código CSC neste computador antes de emitir NFC-e.')
  }

  return NFeCore.create({
    pfx: Buffer.from(certificateBase64, 'base64'),
    senha: password,
    certificate: fiscal.createForgeNfeCertificateProvider(certificateBase64, password),
    ambiente: environment,
    uf,
    ...(requireCsc ? { cIdToken: cscId, csc: cscCode, qrCodeVersao: 2 } : {}),
    sincrono: true,
    transport: fiscal.createVerifiedSefazTransport(),
  })
}

function buildNfceRequest(body, certificate, csc) {
  const issuer = object(body?.issuer)
  const configuration = object(body?.configuration)
  const sale = object(body?.sale)
  if (!issuer || !configuration || !sale) {
    throw new Error('Informe os dados do emitente, a configuração e a venda para preparar a NFC-e.')
  }
  if (!isSupportedEnvironment(configuration.environment)) {
    throw new Error('Selecione um ambiente NFC-e válido.')
  }
  const issuerCnpj = String(issuer.cnpj || '').replace(/\D/g, '')
  const uf = String(issuer.uf || '').toUpperCase()
  if (uf !== 'MA') {
    throw new Error('A emissão NFC-e ainda está configurada somente para emitentes do Maranhão (MA).')
  }
  const localCertificate = validateLocalCertificate(certificate, issuerCnpj)
  const cscId = String(csc?.cscId || '').trim()
  const cscCode = String(csc?.csc || '').trim()
  if (!/^\d+$/.test(cscId) || cscCode.length < 8) {
    throw new Error('Configure o CSC ID e o código CSC neste computador antes de emitir NFC-e.')
  }

  const built = fiscal.buildNfceHomologationPayload({
    sale,
    company: {
      cnpj: issuerCnpj,
      legalName: issuer.legalName,
      tradeName: issuer.tradeName,
      stateRegistration: issuer.stateRegistration,
      street: issuer.street,
      number: issuer.number,
      complement: issuer.complement,
      neighborhood: issuer.neighborhood,
      city: issuer.city,
      uf,
      postalCode: issuer.postalCode,
      municipalityCode: issuer.municipalityCode,
      phone: issuer.phone,
    },
    configuration: {
      environment: configuration.environment,
      crt: configuration.crt,
      series: configuration.series,
      number: configuration.number,
      naturezaOperacao: configuration.naturezaOperacao,
    },
  })
  if (!built.valid) {
    throw new Error(`Dados fiscais da venda incompletos: ${built.missing.join('; ')}.`)
  }
  if (built.cnpj !== localCertificate.certificateCnpj) {
    throw new Error('O CNPJ do certificado A1 não corresponde ao emitente da NFC-e.')
  }
  return {
    nfe: built.nfe,
    cnpj: built.cnpj,
    series: built.serie,
    number: built.numero,
    certificateBase64: localCertificate.certificateBase64,
    password: localCertificate.password,
    uf,
    environment: configuration.environment,
    cscId,
    cscCode,
  }
}

function extractQrCode(xml) {
  const encoded = String(xml || '').match(/<qrCode>([\s\S]*?)<\/qrCode>/)?.[1]?.trim()
  return encoded ? encoded.replace(/&amp;/g, '&') : null
}

function validAccessKeyCheckDigit(accessKey) {
  const body = accessKey.slice(0, 43)
  let weight = 2
  let sum = 0
  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += Number(body[index]) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  const remainder = sum % 11
  const digit = remainder < 2 ? 0 : 11 - remainder
  return Number(accessKey[43]) === digit
}

async function testNfceConnection(body, certificate) {
  const issuer = object(body?.issuer)
  const configuration = object(body?.configuration)
  if (!issuer || !configuration || !isSupportedEnvironment(configuration.environment)) {
    throw new Error('Selecione o emitente e um ambiente NFC-e antes de testar a conexão.')
  }
  const uf = String(issuer.uf || '').toUpperCase()
  if (uf !== 'MA') {
    throw new Error('O teste de conexão NFC-e ainda está configurado somente para o Maranhão (MA).')
  }
  const localCertificate = validateLocalCertificate(certificate, issuer.cnpj)
  const provider = createProvider(
    localCertificate.certificateBase64,
    localCertificate.password,
    uf,
    configuration.environment,
  )
  const result = await provider.statusServico({ modelo: '65' })
  const available = fiscal.isNfeStatusServiceAvailable(result)
  return {
    success: available,
    status: String(result.cStat || ''),
    message: String(result.xMotivo || 'A SEFAZ não retornou uma mensagem de status.'),
    environment: configuration.environment,
    model: '65',
  }
}

async function emitNfce(body, certificate, csc) {
  if (!UUID_PATTERN.test(String(body?.documentId || ''))) {
    throw new Error('Reserve uma numeração NFC-e antes de transmitir.')
  }
  const request = buildNfceRequest(body, certificate, csc)
  const environment = request.environment
  const xml = new DefaultXmlBuilder().build(request.nfe)
  const expectedEnvironmentCode = environment === PRODUCTION_ENVIRONMENT ? '1' : '2'
  if (!/<mod>65<\/mod>/.test(xml) ||
      !new RegExp(`<tpAmb>${expectedEnvironmentCode}</tpAmb>`).test(xml)) {
    throw new Error('A pré-validação não produziu XML NFC-e no ambiente reservado.')
  }

  const transport = fiscal.createVerifiedSefazTransport()
  let signedXml = ''
  let transmissionStarted = false
  const send = transport.send.bind(transport)
  transport.send = async sefazRequest => {
    const match = sefazRequest.xml.match(/<NFe\b[\s\S]*?<\/NFe>/)
    if (!match) throw new Error('Não foi possível identificar a NFC-e assinada antes da transmissão.')
    signedXml = match[0]
    if (!/<infNFeSupl>[\s\S]*?<qrCode>[\s\S]+?<\/qrCode>[\s\S]*?<\/infNFeSupl>/.test(signedXml)) {
      throw new Error('O XML NFC-e não contém o QR Code gerado com o CSC local.')
    }
    const signedXmlValidation = await validateNfeXmlSchema(signedXml)
    if (!signedXmlValidation.valid) {
      throw new Error(`O XML NFC-e assinado não passou na validação XSD local: ${signedXmlValidation.errors.join('; ')}`)
    }
    transmissionStarted = true
    return send(sefazRequest)
  }
  const provider = NFeCore.create({
    pfx: Buffer.from(request.certificateBase64, 'base64'),
    senha: request.password,
    certificate: fiscal.createForgeNfeCertificateProvider(
      request.certificateBase64,
      request.password,
    ),
    ambiente: environment,
    uf: request.uf,
    cIdToken: request.cscId,
    csc: request.cscCode,
    qrCodeVersao: 2,
    sincrono: true,
    xmlBuilder: { build: () => xml },
    transport,
  })
  const serviceStatus = await provider.statusServico({ modelo: '65' })
  if (!fiscal.isNfeStatusServiceAvailable(serviceStatus)) {
    return {
      success: false,
      status: 'sefaz_unavailable',
      sefazStatus: String(serviceStatus.cStat || ''),
      message: String(serviceStatus.xMotivo || 'O serviço NFC-e da SEFAZ está indisponível.'),
    }
  }

  let result
  try {
    result = await provider.transmitir(request.nfe)
    if (!result.autorizada) {
      return {
        success: false,
        status: result.recibo ? 'transmission_unknown' : 'rejected',
        sefazStatus: String(result.codigoStatus || ''),
        message: result.recibo
          ? `A SEFAZ recebeu o lote. Consulte o recibo ${result.recibo} antes de tentar novamente.`
          : String(result.motivo || 'A SEFAZ não autorizou a NFC-e.'),
        accessKey: result.chaveAcesso || null,
        signedXml: result.xmlAssinado || signedXml || null,
        ...(result.recibo ? { receipt: result.recibo, numberMayHaveBeenConsumed: true } : {}),
      }
    }
  } catch (error) {
    const rejected = error?.name === 'SefazRejectError' && /^\d{3}$/.test(String(error?.cStat || ''))
    return {
      success: false,
      status: rejected ? 'rejected' : transmissionStarted ? 'transmission_unknown' : 'not_transmitted',
      sefazStatus: typeof error?.cStat === 'string' ? error.cStat : null,
      message: error instanceof Error ? error.message : 'A resposta da SEFAZ não pôde ser confirmada.',
      accessKey: signedXml.match(/Id="NFe(\d{44})"/)?.[1] || null,
      signedXml: signedXml || null,
      numberMayHaveBeenConsumed: transmissionStarted && !rejected,
    }
  }

  const authorization = fiscal.validateNfceAuthorizationResult(result, {
    issuerCnpj: request.cnpj,
    series: request.series,
    number: request.number,
    environment,
  })
  if (!authorization.valid) {
    return {
      success: false,
      status: 'transmission_unknown',
      sefazStatus: String(result.codigoStatus || ''),
      message: `A SEFAZ indicou possível autorização, mas o retorno NFC-e não pôde ser validado: ${authorization.error} Consulte a situação antes de retransmitir.`,
      accessKey: result.chaveAcesso || null,
      signedXml: result.xmlAssinado || signedXml || null,
      numberMayHaveBeenConsumed: true,
    }
  }

  try {
    const danfce = await new GerarCupomUseCase().execute(result.xmlProtocolado)
    const qrCode = extractQrCode(result.xmlAssinado)
    if (!qrCode) throw new Error('O XML autorizado não contém o QR Code da NFC-e.')
    const authorizationAttestation = fiscal.createNfceAuthorizationAttestation({
      documentId: body.documentId,
      environment,
      accessKey: result.chaveAcesso,
      protocol: result.protocolo,
      sefazStatus: String(result.codigoStatus),
      authorizedAt: result.dataAutorizacao?.toISOString() || null,
      signedXml: result.xmlAssinado,
      authorizedXml: result.xmlProtocolado,
      danfce,
      certificateBase64: request.certificateBase64,
      password: request.password,
    })
    return {
      success: true,
      status: 'authorized',
      environment,
      sefazStatus: String(result.codigoStatus),
      message: String(result.motivo || 'NFC-e autorizada pela SEFAZ.'),
      accessKey: result.chaveAcesso,
      protocol: result.protocolo,
      number: request.number,
      series: request.series,
      qrCode,
      xmlAuthorized: result.xmlProtocolado,
      signedXml: result.xmlAssinado,
      danfceBase64: danfce.toString('base64'),
      authorizationAttestation,
    }
  } catch (error) {
    return {
      success: false,
      status: 'transmission_unknown',
      sefazStatus: String(result.codigoStatus || ''),
      message: `A NFC-e foi autorizada, mas a geração/validação local dos documentos falhou. Não retransmita; chave ${result.chaveAcesso}. ${error instanceof Error ? error.message : ''}`,
      accessKey: result.chaveAcesso,
      protocol: result.protocolo,
      signedXml: result.xmlAssinado,
      xmlAuthorized: result.xmlProtocolado,
      numberMayHaveBeenConsumed: true,
    }
  }
}

async function cancelNfce(body, certificate) {
  const accessKey = String(body?.accessKey || '')
  const protocol = String(body?.protocol || '')
  const justification = String(body?.justification || '').trim()
  const environment = body?.environment
  if (!isSupportedEnvironment(environment)) {
    throw new Error('Selecione o ambiente autorizado da NFC-e antes de cancelar.')
  }
  if (!/^\d{44}$/.test(accessKey) ||
      accessKey.slice(20, 22) !== '65' ||
      !validAccessKeyCheckDigit(accessKey)) {
    throw new Error('Informe uma chave de acesso válida de NFC-e modelo 65.')
  }
  if (!/^\d{15}$/.test(protocol)) throw new Error('Informe o protocolo de autorização da NFC-e.')
  if (justification.length < 15 || justification.length > 255) {
    throw new Error('A justificativa do cancelamento deve ter entre 15 e 255 caracteres.')
  }
  const localCertificate = validateLocalCertificate(certificate, accessKey.slice(6, 20))
  const uf = accessKey.slice(0, 2) === '21' ? 'MA' : ''
  if (!uf) throw new Error('O cancelamento NFC-e ainda está configurado somente para chaves do Maranhão (MA).')
  const provider = createProvider(
    localCertificate.certificateBase64,
    localCertificate.password,
    uf,
    environment,
  )
  const result = await provider.cancelar({
    chaveAcesso: accessKey,
    cnpj: localCertificate.certificateCnpj,
    protocolo: protocol,
    justificativa: justification,
  })
  return {
    success: result.success === true,
    status: result.success ? 'cancelled' : 'rejected',
    accessKey,
    protocol: result.protocolo || null,
    sefazStatus: String(result.codigoStatus || ''),
    message: String(result.motivo || 'A SEFAZ não confirmou o cancelamento da NFC-e.'),
    xmlEvent: result.xmlEvento || null,
  }
}

module.exports = {
  buildNfceRequest,
  emitNfce,
  testNfceConnection,
  cancelNfce,
}
