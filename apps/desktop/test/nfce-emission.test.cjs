const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const {
  buildNfcePayload,
  validateNfceRequest,
  validateNfceConnectionRequest,
  testNfceConnection,
  emitNfce,
  consultNfce,
  productionGateError,
  alignEmissionDateWithSefazClock,
  nfceConsultationUrls,
  fixNfceConsultationUrls,
  canonicalSignedXml,
} = require('../src/fiscal.cjs')

const CNPJ = '11222333000181'
const DOCUMENT_ID = '123e4567-e89b-42d3-a456-426614174000'

function nfceInput(overrides = {}) {
  const input = {
    sale: {
      number: 'VENDA-001',
      subtotal: 100,
      discount: 0,
      total: 100,
      items: [{
        product_id: 'product-test',
        name: 'Produto de teste',
        quantity: 1,
        unit_price: 100,
        total: 100,
        product: {
          unit: 'UN',
          barcode: null,
          product_nfe_sales_profiles: {
            ncm: '22021000',
            cfop: '5102',
            origin: '0',
            cest_applicable: false,
            tax_confirmed_by: 'contador-responsavel',
            tax_confirmed_at: '2026-12-25T00:00:00.000Z',
            icms: { csosn: '102' },
            pis: { cst: '49', aliquota: 0 },
            cofins: { cst: '49', aliquota: 0 },
          },
        },
      }],
      payments: [{ method: 'cash', amount: 120 }],
    },
    company: {
      cnpj: CNPJ,
      legalName: 'Mercado de Teste LTDA',
      stateRegistration: '123456789',
      street: 'Rua de Teste',
      number: '100',
      neighborhood: 'Centro',
      city: 'Açailândia',
      municipalityCode: '2100055',
      uf: 'MA',
      postalCode: '65930000',
    },
    configuration: {
      environment: 'homologacao',
      crt: 1,
      series: 1,
      number: 123,
      troco: 20,
    },
    recipient: {},
  }
  return {
    ...input,
    ...overrides,
    configuration: { ...input.configuration, ...(overrides.configuration || {}) },
    sale: { ...input.sale, ...(overrides.sale || {}) },
    company: { ...input.company, ...(overrides.company || {}) },
    recipient: { ...input.recipient, ...(overrides.recipient || {}) },
  }
}

function accessKey65() {
  const base = `212612${CNPJ}65001000000123112345678`
  let sum = 0
  let weight = 2
  for (let index = base.length - 1; index >= 0; index -= 1) {
    sum += Number(base[index]) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  const rest = sum % 11
  const digit = rest === 0 || rest === 1 ? 0 : 11 - rest
  return `${base}${digit}`
}

function signedXml(key) {
  const qrCode = `https://www.sefaz.ma.gov.br/nfce/qrcode?p=${key}|2|1|1|hash`
  return `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${key}" versao="4.00"/>` +
    `<infNFeSupl><qrCode>${qrCode}</qrCode></infNFeSupl></NFe>`
}

const certificateOk = () => ({
  valid: true,
  hasCnpj: true,
  hasClientAuth: true,
  cnpj: CNPJ,
})

function emitArgs(provider, overrides = {}) {
  const built = buildNfcePayload(nfceInput())
  assert.equal(built.valid, true, JSON.stringify(built.missing))
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  return {
    nfce: built.nfce,
    documentId: DOCUMENT_ID,
    environment: 'homologacao',
    uf: 'MA',
    cscId: '1',
    csc: 'csc-de-teste-123456',
    certificadoBase64: 'fake',
    certificadoSenha: 'fake',
    cnpj: CNPJ,
    deps: {
      providerFactory: ({ transport }) =>
        (typeof provider === 'function' ? provider(transport) : provider),
      transportFactory: () => ({ send: async () => ({ xml: '<ret/>' }) }),
      verifySignedXmlFn: async () => ({ valid: true }),
      validateCertificateFn: certificateOk,
      validateAuthorizationFn: () => ({ valid: true }),
      danfeFn: async () => Buffer.from('%PDF-fake'),
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    },
    ...overrides,
  }
}

const statusOk = async () => ({ cStat: '107', xMotivo: 'Servico em Operacao', emOperacao: true })

test('builds NFC-e model 65 payload in homologation with troco and optional recipient', () => {
  const built = buildNfcePayload(nfceInput())
  assert.equal(built.valid, true, JSON.stringify(built.missing))
  const ide = built.nfce.identificacao
  assert.equal(ide.modelo, '65')
  assert.equal(ide.tipoImpressao, 4)
  assert.equal(ide.presencaComprador, 1)
  assert.equal(ide.consumidorFinal, 1)
  assert.equal(ide.destinoOperacao, 1)
  assert.equal(ide.ambiente, 2)
  assert.equal(built.nfce.pagamento.troco, 20)
  assert.equal(built.nfce.pagamento.pagamentos[0].formaPagamento, '01')
  assert.equal(
    built.nfce.destinatario.nome,
    'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL',
  )
  // Rejeicao 373: xProd do primeiro item e texto fixo em homologacao.
  assert.equal(
    built.nfce.produtos[0].descricao,
    'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL',
  )
  assert.equal(validateNfceRequest({
    environment: 'homologacao',
    crt: 1,
    nfce: built.nfce,
  }).valid, true)
})

test('homologacao troca so o primeiro item; producao mantem descricao e nome reais', () => {
  const input = nfceInput()
  const second = structuredClone(input.sale.items[0])
  input.sale.items[0].name = 'Refrigerante Guaraná Jesus PET 2L'
  input.sale.items[0].unit_price = 60
  input.sale.items[0].total = 60
  second.name = 'Arroz Branco Tipo 1 5kg'
  second.unit_price = 40
  second.total = 40
  input.sale.items.push(second)

  const homologation = buildNfcePayload(input)
  assert.equal(homologation.valid, true, JSON.stringify(homologation.missing))
  assert.equal(
    homologation.nfce.produtos[0].descricao,
    'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL',
  )
  assert.equal(homologation.nfce.produtos[1].descricao, 'Arroz Branco Tipo 1 5kg')
  // O nome real continua na venda/cadastro: so o XML de homologacao muda.
  assert.equal(input.sale.items[0].name, 'Refrigerante Guaraná Jesus PET 2L')

  const productionInput = structuredClone(input)
  productionInput.configuration.environment = 'producao'
  productionInput.configuration.productionConfirmed = true
  productionInput.recipient = { document: '52998224725', name: 'Consumidor' }
  const production = buildNfcePayload(productionInput)
  assert.equal(production.valid, true, JSON.stringify(production.missing))
  assert.equal(
    production.nfce.produtos[0].descricao,
    'Refrigerante Guaraná Jesus PET 2L',
  )
  assert.equal(production.nfce.destinatario.nome, 'Consumidor')

  // Validador barra payload manual fora da regra, nos dois ambientes.
  const wrongHomologation = structuredClone(homologation.nfce)
  wrongHomologation.produtos[0].descricao = 'Refrigerante Guaraná Jesus PET 2L'
  const rejectedHomologation = validateNfceRequest({
    environment: 'homologacao', crt: 1, nfce: wrongHomologation,
  })
  assert.equal(rejectedHomologation.valid, false)
  assert.match(rejectedHomologation.missing.join(','), /produtos\[1\]\.descricao de homologacao/)

  const leakedProduction = structuredClone(production.nfce)
  leakedProduction.produtos[0].descricao =
    'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL'
  const rejectedProduction = validateNfceRequest({
    environment: 'producao', productionConfirmed: true, crt: 1, nfce: leakedProduction,
  })
  assert.equal(rejectedProduction.valid, false)
  assert.match(rejectedProduction.missing.join(','), /descricao real em producao/)
})

test('production requires explicit confirmation and maps tpAmb 1', () => {
  const withoutConfirmation = buildNfcePayload(nfceInput({
    configuration: { environment: 'producao' },
  }))
  assert.equal(withoutConfirmation.valid, false)
  assert.match(withoutConfirmation.missing.join(','), /confirmação explícita de produção/)

  const confirmed = buildNfcePayload(nfceInput({
    configuration: { environment: 'producao', productionConfirmed: true },
    recipient: { document: '52998224725', name: 'Consumidor' },
  }))
  assert.equal(confirmed.valid, true, JSON.stringify(confirmed.missing))
  assert.equal(confirmed.nfce.identificacao.ambiente, 1)
  assert.equal(confirmed.nfce.destinatario.cpf, '52998224725')
  assert.equal(productionGateError('producao', false) !== null, true)
  assert.equal(productionGateError('producao', true), null)
  assert.equal(productionGateError('homologacao', false), null)
})

test('C10: producao exige perfil tributario confirmado e CEST definido', () => {
  const unconfirmed = nfceInput({
    configuration: { environment: 'producao', productionConfirmed: true },
  })
  unconfirmed.sale.items[0].product.product_nfe_sales_profiles.tax_confirmed_by = null
  unconfirmed.sale.items[0].product.product_nfe_sales_profiles.tax_confirmed_at = null
  const blocked = buildNfcePayload(unconfirmed)
  assert.equal(blocked.valid, false)
  assert.match(blocked.missing.join(','), /perfil tributário confirmado/)

  const cestUndefined = nfceInput({
    configuration: { environment: 'producao', productionConfirmed: true },
  })
  cestUndefined.sale.items[0].product.product_nfe_sales_profiles.cest_applicable = null
  assert.match(buildNfcePayload(cestUndefined).missing.join(','), /aplicabilidade do CEST/)

  const cestMissing = nfceInput({
    configuration: { environment: 'producao', productionConfirmed: true },
  })
  cestMissing.sale.items[0].product.product_nfe_sales_profiles.cest_applicable = true
  assert.match(buildNfcePayload(cestMissing).missing.join(','), /CEST de 7 dígitos/)

  // Homologacao continua possivel sem confirmacao (ambiente de teste).
  const homologation = nfceInput()
  homologation.sale.items[0].product.product_nfe_sales_profiles.tax_confirmed_by = null
  homologation.sale.items[0].product.product_nfe_sales_profiles.tax_confirmed_at = null
  assert.equal(buildNfcePayload(homologation).valid, true)
})

test('rejects invalid consumer CPF, interstate CFOP and mismatched municipality UF', () => {
  assert.equal(buildNfcePayload(nfceInput({
    recipient: { document: '11111111111' },
  })).valid, false)

  const interstate = nfceInput()
  interstate.sale.items[0].product.product_nfe_sales_profiles.cfop = '6102'
  assert.equal(buildNfcePayload(interstate).valid, false)

  assert.equal(buildNfcePayload(nfceInput({
    company: { municipalityCode: '3550308' },
  })).valid, false)
})

test('maps pix, card and store credit payments', () => {
  const built = buildNfcePayload(nfceInput({
    sale: {
      payments: [
        { method: 'pix', amount: 40 },
        { method: 'credit', amount: 30 },
        { method: 'store_credit', amount: 30 },
      ],
    },
    configuration: { troco: 0 },
  }))
  assert.equal(built.valid, true, JSON.stringify(built.missing))
  assert.deepEqual(
    built.nfce.pagamento.pagamentos.map(payment => payment.formaPagamento),
    ['17', '03', '05'],
  )
  assert.equal(built.nfce.pagamento.pagamentos[2].indicadorPagamento, 1)
})

test('connection request validates environment and production gate', () => {
  assert.equal(validateNfceConnectionRequest({
    environment: 'homologacao',
    cnpj: CNPJ,
    uf: 'MA',
  }).valid, true)
  assert.equal(validateNfceConnectionRequest({
    environment: 'producao',
    cnpj: CNPJ,
    uf: 'MA',
  }).valid, false)
  assert.equal(validateNfceConnectionRequest({
    environment: 'producao',
    productionConfirmed: true,
    cnpj: CNPJ,
    uf: 'MA',
  }).valid, true)
})

test('status service model 65 diagnoses connection without transmitting', async () => {
  let requestedModel = null
  const result = await testNfceConnection({
    certificadoBase64: 'fake',
    certificadoSenha: 'fake',
    cnpj: CNPJ,
    uf: 'MA',
    environment: 'producao',
    productionConfirmed: true,
    deps: {
      validateCertificateFn: certificateOk,
      providerFactory: () => ({
        statusServico: async ({ modelo }) => {
          requestedModel = modelo
          return { cStat: '107', xMotivo: 'Servico em Operacao', emOperacao: true }
        },
      }),
    },
  })
  assert.equal(requestedModel, '65')
  assert.equal(result.success, true)
  assert.equal(result.environment, 'producao')
})

test('emit requires CSC and certificate from the same CNPJ', async () => {
  const provider = { statusServico: statusOk, transmitir: async () => ({}) }
  await assert.rejects(
    emitNfce(emitArgs(provider, { csc: '' })),
    /CSC/,
  )
  const wrongCnpj = emitArgs(provider)
  wrongCnpj.deps.validateCertificateFn = () => ({
    valid: true,
    hasCnpj: true,
    hasClientAuth: true,
    cnpj: '12345678000195',
  })
  await assert.rejects(emitNfce(wrongCnpj), /não corresponde ao emitente/)
})

test('does not transmit when SEFAZ status service is unavailable', async () => {
  let transmitted = false
  const provider = {
    statusServico: async () => ({ cStat: '108', xMotivo: 'Servico Paralisado Momentaneamente' }),
    transmitir: async () => { transmitted = true },
  }
  const result = await emitNfce(emitArgs(provider))
  assert.equal(result.status, 'sefaz_unavailable')
  assert.equal(result.numberMayHaveBeenConsumed, false)
  assert.equal(transmitted, false)
})

test('authorized transmission returns protocol, QR code and v2 attestation', async () => {
  const key = accessKey65()
  const xml = signedXml(key)
  const provider = {
    statusServico: statusOk,
    transmitir: async () => ({
      autorizada: true,
      codigoStatus: '100',
      motivo: 'Autorizado o uso da NF-e',
      protocolo: '135260000000001',
      chaveAcesso: key,
      xmlAssinado: xml,
      xmlProtocolado: `<nfeProc>${xml}</nfeProc>`,
      dataAutorizacao: new Date('2026-12-24T15:00:00Z'),
    }),
  }
  const result = await emitNfce(emitArgs(provider))
  assert.equal(result.success, true)
  assert.equal(result.protocol, '135260000000001')
  assert.match(result.qrCode, /^http:\/\/www\.hom\.nfce\.sefaz\.ma\.gov\.br\/portal\/consultarNFCe\.jsp\?p=/)
  assert.equal(result.authorizationAttestation.payload.version, 3)
  assert.equal(result.authorizationAttestation.payload.documentType, 'nfce')
  assert.equal(result.authorizationAttestation.payload.qrCode, result.qrCode)
})

test('rejeicao 703: relogio adiantado alinha dhEmi com a hora da SEFAZ e avisa', async () => {
  const now = new Date('2026-12-25T19:50:00-03:00')
  const sefazTime = new Date(now.getTime() - 20 * 60_000)
  const doc = { identificacao: { dataEmissao: new Date(now) } }
  const aligned = alignEmissionDateWithSefazClock(
    doc, { dataHora: sefazTime.toISOString() }, now,
  )
  assert.equal(aligned.adjusted, true)
  assert.equal(doc.identificacao.dataEmissao.getTime(), sefazTime.getTime() - 30_000)
  assert.match(aligned.clockWarning, /20 min adiantado/)
  assert.match(aligned.clockWarning, /Sincronizar agora/)

  // Relogio certo: sem aviso e dhEmi nunca no futuro vs SEFAZ.
  const okDoc = { identificacao: { dataEmissao: new Date(now) } }
  const ok = alignEmissionDateWithSefazClock(okDoc, { dataHora: now.toISOString() }, now)
  assert.equal(ok.clockWarning, null)
  assert.ok(okDoc.identificacao.dataEmissao.getTime() <= now.getTime() - 30_000)

  // Sem hora da SEFAZ: margem de 2 minutos para tras.
  const fallbackDoc = { identificacao: { dataEmissao: new Date(now) } }
  alignEmissionDateWithSefazClock(fallbackDoc, {}, now)
  assert.equal(fallbackDoc.identificacao.dataEmissao.getTime(), now.getTime() - 120_000)

  // Emissao real: status traz dhRecbto 20 min atras do relogio local;
  // o que vai para transmitir ja sai alinhado e o aviso volta no resultado.
  const key = accessKey65()
  const xml = signedXml(key)
  let transmittedEmission = null
  const provider = {
    statusServico: async () => ({
      cStat: '107',
      xMotivo: 'Servico em Operacao',
      emOperacao: true,
      dataHora: new Date(Date.now() - 20 * 60_000).toISOString(),
    }),
    transmitir: async nfce => {
      transmittedEmission = nfce.identificacao.dataEmissao
      return {
        autorizada: true,
        codigoStatus: '100',
        motivo: 'Autorizado o uso da NF-e',
        protocolo: '135260000000001',
        chaveAcesso: key,
        xmlAssinado: xml,
        xmlProtocolado: `<nfeProc>${xml}</nfeProc>`,
        dataAutorizacao: new Date(),
      }
    },
  }
  const result = await emitNfce(emitArgs(provider))
  assert.equal(result.success, true)
  assert.ok(transmittedEmission.getTime() <= Date.now() - 19 * 60_000)
  assert.match(result.clockWarning, /adiantado/)
})

test('rejeicoes 395/878: QR Code MA http e urlChave MA sem esquema nos dois ambientes', async () => {
  assert.deepEqual(nfceConsultationUrls('MA', 'homologacao'), {
    qrCodeBase: 'http://www.hom.nfce.sefaz.ma.gov.br/portal/consultarNFCe.jsp',
    urlChave: 'www.sefaz.ma.gov.br/nfce/consulta',
  })
  assert.deepEqual(nfceConsultationUrls('MA', 'producao'), {
    qrCodeBase: 'http://www.nfce.sefaz.ma.gov.br/portal/consultarNFCe.jsp',
    urlChave: 'www.sefaz.ma.gov.br/nfce/consulta',
  })
  const key = accessKey65()
  const httpsXml = signedXml(key).replace(
    'https://www.sefaz.ma.gov.br/nfce/qrcode',
    'https://www.hom.nfce.sefaz.ma.gov.br/portal/consultarNFCe.jsp',
  ).replace('</infNFeSupl>', '<urlChave>https://errado.example/</urlChave></infNFeSupl>')
  const fixed = fixNfceConsultationUrls(httpsXml, 'MA', 'homologacao')
  assert.match(fixed, /<qrCode>http:\/\/www\.hom\.nfce\.sefaz\.ma\.gov\.br\/portal\/consultarNFCe\.jsp\?p=/)
  assert.match(fixed, /<urlChave>www\.sefaz\.ma\.gov\.br\/nfce\/consulta<\/urlChave>/)

  // Envelope que sai pelo transport ja vai corrigido, e o XML guardado tambem.
  let sentXml = ''
  const provider = transport => ({
    statusServico: statusOk,
    transmitir: async () => {
      await transport.send({ xml: `<enviNFe>${httpsXml}</enviNFe>` })
      return {
        autorizada: true,
        codigoStatus: '100',
        motivo: 'Autorizado o uso da NF-e',
        protocolo: '135260000000001',
        chaveAcesso: key,
        xmlAssinado: httpsXml,
        xmlProtocolado: `<nfeProc>${httpsXml}</nfeProc>`,
        dataAutorizacao: new Date(),
      }
    },
  })
  const args = emitArgs(provider)
  args.deps.transportFactory = () => ({
    send: async request => { sentXml = request.xml; return { xml: '<ret/>' } },
  })
  const result = await emitNfce(args)
  assert.equal(result.success, true)
  assert.match(sentXml, /http:\/\/www\.hom\.nfce\.sefaz\.ma\.gov\.br/)
  assert.doesNotMatch(sentXml, /https:\/\/www\.hom\.nfce/)
  assert.match(result.signedXml, /http:\/\/www\.hom\.nfce\.sefaz\.ma\.gov\.br/)
  assert.match(result.qrCode, /^http:\/\/www\.hom\.nfce\.sefaz\.ma\.gov\.br\//)
  // 878: envelope transmitido e XML guardado com urlChave oficial sem esquema.
  assert.match(sentXml, /<urlChave>www\.sefaz\.ma\.gov\.br\/nfce\/consulta<\/urlChave>/)
  assert.doesNotMatch(sentXml, /<urlChave>https?:\/\//)
  assert.match(result.signedXml, /<urlChave>www\.sefaz\.ma\.gov\.br\/nfce\/consulta<\/urlChave>/)
  assert.doesNotMatch(result.signedXml, /<urlChave>https?:\/\//)
  // Producao: mesma urlChave oficial, QR de producao.
  const fixedProd = fixNfceConsultationUrls(httpsXml, 'MA', 'producao')
  assert.match(fixedProd, /<qrCode>http:\/\/www\.nfce\.sefaz\.ma\.gov\.br\/portal\/consultarNFCe\.jsp\?p=/)
  assert.match(fixedProd, /<urlChave>www\.sefaz\.ma\.gov\.br\/nfce\/consulta<\/urlChave>/)
})

test('varredura preventiva: schema 4.00, CEST nao aplicavel e campos longos', () => {
  const input = nfceInput()
  input.company.street = 'R'.repeat(90)
  input.company.number = '1'.repeat(90)
  input.company.neighborhood = 'B'.repeat(90)
  input.sale.items[0].product.unit = 'QUILOGRAMA'
  const profile = input.sale.items[0].product.product_nfe_sales_profiles
  profile.cest = '0302100'
  profile.cest_applicable = false
  const built = buildNfcePayload(input)
  assert.equal(built.valid, true, JSON.stringify(built.missing))
  const endereco = built.nfce.emitente.endereco
  assert.equal(endereco.logradouro.length, 60)
  assert.equal(endereco.numero.length, 60)
  assert.equal(endereco.bairro.length, 60)
  assert.equal(built.nfce.produtos[0].unidade, 'QUILOG')
  // CEST de produto sem ST nao vai no XML (rejeicao de CEST divergente).
  assert.equal(built.nfce.produtos[0].cest, undefined)
  // CEST aplicavel malformado vira pendencia clara antes de transmitir.
  profile.cest_applicable = true
  profile.cest = '123'
  const invalid = buildNfcePayload(input)
  assert.equal(invalid.valid, false)
  assert.match(invalid.missing.join(' '), /CEST de 7/)
})

test('rejection, denial, cStat 150 and timeout never retransmit automatically', async () => {
  const scenarios = [
    {
      error: Object.assign(new Error('Rejeicao: falha de schema'), {
        name: 'SefazRejectError',
        cStat: '215',
      }),
      status: 'rejected',
      consumed: false,
    },
    {
      error: Object.assign(new Error('Denegada'), { cStat: '301' }),
      status: 'denied',
      consumed: true,
    },
    {
      error: Object.assign(new Error('Autorizada fora de prazo'), { cStat: '150' }),
      status: 'transmission_error',
      consumed: true,
    },
    {
      error: new Error('socket timeout'),
      status: 'transmission_error',
      consumed: true,
    },
  ]
  for (const scenario of scenarios) {
    let transmissions = 0
    const provider = transport => ({
      statusServico: statusOk,
      transmitir: async () => {
        transmissions += 1
        // Como a biblioteca real: o envelope de autorizacao sai pelo
        // transport.send antes de qualquer timeout/rejeicao da SEFAZ.
        await transport.send({
          xml: `<enviNFe>${signedXml(accessKey65())}</enviNFe>`,
        })
        throw scenario.error
      },
    })
    const result = await emitNfce(emitArgs(provider))
    assert.equal(result.status, scenario.status)
    assert.equal(result.numberMayHaveBeenConsumed, scenario.consumed)
    assert.equal(transmissions, 1)
  }
})

test('consult by access key confirms authorization and keeps pending otherwise', async () => {
  const key = accessKey65()
  const xml = signedXml(key)
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const base = {
    certificadoBase64: 'fake',
    certificadoSenha: 'fake',
    accessKey: key,
    signedXml: xml,
    documentId: DOCUMENT_ID,
    environment: 'homologacao',
    deps: {
      validateCertificateFn: certificateOk,
      validateAuthorizationFn: () => ({ valid: true }),
      danfeFn: async () => Buffer.from('%PDF-fake'),
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    },
  }
  const authorized = await consultNfce({
    ...base,
    deps: {
      ...base.deps,
      providerFactory: () => ({
        consultarProtocolo: async () => ({
          codigoStatus: '100',
          motivo: 'Autorizado o uso da NF-e',
          protocolo: '135260000000001',
          xmlProtocolado: `<nfeProc>${xml}</nfeProc>`,
        }),
      }),
    },
  })
  assert.equal(authorized.success, true)
  assert.equal(authorized.authorizationAttestation.payload.version, 3)

  const pending = await consultNfce({
    ...base,
    deps: {
      ...base.deps,
      providerFactory: () => ({
        consultarProtocolo: async () => ({
          codigoStatus: '217',
          motivo: 'NF-e nao consta na base de dados da SEFAZ',
        }),
      }),
    },
  })
  assert.equal(pending.success, false)
  assert.equal(pending.status, 'transmission_error')
})

test('migration gates production, reserves numbering and keeps CSC out of Supabase', () => {
  const migration = fs.readFileSync(
    path.resolve(__dirname, '../../../supabase/migrations/202612240009_nfce_emission.sql'),
    'utf8',
  )
  assert.match(migration, /set_nfce_emission_enabled/)
  assert.match(migration, /reserve_nfce_document/)
  assert.match(migration, /record_nfce_result/)
  assert.match(migration, /guard_nfce_emission/)
  assert.match(migration, /p_production_confirmed/)
  assert.match(migration, /nfce_production_enabled_at/)
  assert.doesNotMatch(migration, /p_csc\b|csc_value|vault\.create_secret/i)
})

test('edge function accepts v2 NFC-e attestation without breaking v1 NF-e', () => {
  const edge = fs.readFileSync(
    path.resolve(__dirname, '../../../supabase/functions/nfe-authorized-result/index.ts'),
    'utf8',
  )
  assert.match(edge, /version: 1 \| 2/)
  assert.match(edge, /record_nfce_result/)
  assert.match(edge, /record_nfe_homologation_result/)
  assert.match(edge, /infNFeSupl/)
})


test('XML assinado canonico remove declaracao <?xml?> (atestacao nao diverge do vinculado)', () => {
  const element = '<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe1"/></NFe>'
  assert.equal(canonicalSignedXml(`<?xml version="1.0" encoding="UTF-8"?>${element}`), element)
  assert.equal(canonicalSignedXml(element), element)
})
