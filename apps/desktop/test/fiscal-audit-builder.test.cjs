// Correções da auditoria NFC-e (desktop): UF sem padrão silencioso, teto de
// numeração, validações do builder, CSOSN 101/500, transporte sem normalizar
// XML assinado, validade do A1 na data do documento e consulta denegada.
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const forge = require('node-forge')
const { DefaultXmlBuilder, DefaultXmlSigner, verificarAssinatura } = require('@brasil-fiscal/nfe')
const {
  buildNfcePayload,
  validateNfceRequest,
  validateNfceConnectionRequest,
  normalizeUf,
  normalizeCscId,
  consultNfce,
  VerifiedSefazTransport,
  validateSefazAuthorizationResult,
} = require('../src/fiscal.cjs')

const CNPJ = '11222333000181'
const DOCUMENT_ID = '123e4567-e89b-42d3-a456-426614174003'

function nfceInput(overrides = {}) {
  const input = {
    sale: {
      number: 'VENDA-001', subtotal: 100, discount: 0, total: 100,
      items: [{
        product_id: 'p1', name: 'Produto', quantity: 2, unit_price: 50, total: 100,
        product: {
          unit: 'UN', barcode: null,
          product_nfe_sales_profiles: {
            ncm: '22021000', cfop: '5102', origin: '0', cest_applicable: false,
            tax_confirmed_by: 'contador', tax_confirmed_at: '2026-12-25T00:00:00.000Z',
            icms: { csosn: '102' },
            pis: { cst: '49', aliquota: 0 },
            cofins: { cst: '49', aliquota: 0 },
          },
        },
      }],
      payments: [{ method: 'cash', amount: 100 }],
    },
    company: {
      cnpj: CNPJ, legalName: 'Mercado LTDA', stateRegistration: '123456789',
      street: 'Rua A', number: '100', neighborhood: 'Centro', city: 'Açailândia',
      municipalityCode: '2100055', uf: 'MA', postalCode: '65930000',
    },
    configuration: { environment: 'homologacao', crt: 1, series: 1, number: 123, troco: 0 },
    recipient: {},
  }
  return {
    ...input, ...overrides,
    configuration: { ...input.configuration, ...(overrides.configuration || {}) },
    sale: { ...input.sale, ...(overrides.sale || {}) },
    company: { ...input.company, ...(overrides.company || {}) },
  }
}

function withIcms(icms) {
  const input = nfceInput()
  input.sale.items[0].product.product_nfe_sales_profiles.icms = icms
  return input
}

test('UF vazia ou inválida não vira MA silenciosamente', () => {
  assert.equal(normalizeUf(''), null)
  assert.equal(normalizeUf(undefined), null)
  assert.equal(normalizeUf('55'), null)
  assert.equal(normalizeUf('ma'), 'MA')
  const empty = validateNfceConnectionRequest({ environment: 'homologacao', cnpj: CNPJ, uf: '' })
  assert.equal(empty.valid, false)
  assert.match(empty.error, /Informe a UF/)
  const invalid = validateNfceConnectionRequest({ environment: 'homologacao', cnpj: CNPJ, uf: '55' })
  assert.equal(invalid.valid, false)
  assert.match(invalid.error, /"55" não é uma UF válida/)
  const built = buildNfcePayload(nfceInput({ company: { uf: '' }, configuration: { uf: '' } }))
  assert.equal(built.valid, false)
  assert.match(built.missing.join(','), /UF válida/)
})

test('teto de série e número no builder e na validação direta', () => {
  const overNumber = buildNfcePayload(nfceInput({ configuration: { number: 1_000_000_000 } }))
  assert.equal(overNumber.valid, false)
  assert.match(overNumber.missing.join(','), /999999999/)
  const atCeiling = buildNfcePayload(nfceInput({ configuration: { number: 999_999_999 } }))
  assert.equal(atCeiling.valid, true, JSON.stringify(atCeiling.missing))
  const overSeries = buildNfcePayload(nfceInput({ configuration: { series: 1000 } }))
  assert.equal(overSeries.valid, false)

  const built = buildNfcePayload(nfceInput())
  built.nfce.identificacao.numero = 1_000_000_000
  const validation = validateNfceRequest({
    environment: 'homologacao', crt: 1, nfce: built.nfce,
  })
  assert.equal(validation.valid, false)
  assert.match(validation.missing.join(','), /identificacao\.numero/)
})

test('builder recusa item quantidade × unitário ≠ total', () => {
  const input = nfceInput()
  input.sale.items[0].total = 90
  input.sale.total = 90
  input.sale.payments = [{ method: 'cash', amount: 90 }]
  const built = buildNfcePayload(input)
  assert.equal(built.valid, false)
  assert.match(built.missing.join(','), /quantidade × valor unitário/)
})

test('builder recusa desconto inválido, pagamento ≤ 0 e troco inválido', () => {
  const negativeDiscount = buildNfcePayload(nfceInput({
    sale: { discount: -5, total: 105, payments: [{ method: 'cash', amount: 105 }] },
  }))
  assert.equal(negativeDiscount.valid, false)
  assert.match(negativeDiscount.missing.join(','), /desconto.*negativo/)

  const hugeDiscount = buildNfcePayload(nfceInput({
    sale: { discount: 150, total: 100 },
  }))
  assert.equal(hugeDiscount.valid, false)
  assert.match(hugeDiscount.missing.join(','), /desconto.*maior/)

  const zeroPayment = buildNfcePayload(nfceInput({
    sale: { payments: [{ method: 'cash', amount: 0 }, { method: 'pix', amount: 100 }] },
  }))
  assert.equal(zeroPayment.valid, false)
  assert.match(zeroPayment.missing.join(','), /pagamento 1 com valor inválido/)

  const trocoSemDinheiro = buildNfcePayload(nfceInput({
    sale: { payments: [{ method: 'pix', amount: 120 }] },
    configuration: { troco: 20 },
  }))
  assert.equal(trocoSemDinheiro.valid, false)
  assert.match(trocoSemDinheiro.missing.join(','), /troco maior que o valor pago em dinheiro/)

  const trocoOk = buildNfcePayload(nfceInput({
    sale: { payments: [{ method: 'cash', amount: 120 }] },
    configuration: { troco: 20 },
  }))
  assert.equal(trocoOk.valid, true, JSON.stringify(trocoOk.missing))
  assert.equal(trocoOk.nfce.pagamento.troco, 20)
})

test('CSOSN 101 e proibido na NFC-e 65 (rejeicao 383), barrado localmente', () => {
  const built = buildNfcePayload(withIcms({ csosn: '101', aliquotaCreditoSN: 2.5 }))
  assert.equal(built.valid, false)
  assert.match(built.missing.join(','), /CSOSN 101 não é permitido na NFC-e/)
  assert.match(built.missing.join(','), /383/)
  for (const csosn of ['201', '202', '203']) {
    const blocked = buildNfcePayload(withIcms({ csosn }))
    assert.equal(blocked.valid, false, csosn)
    assert.match(blocked.missing.join(','), /383/)
  }
})

test('CSOSN 500 gera ICMSSN500 com CFOP 5405 e barra CFOP 5102', () => {
  const wrongCfop = buildNfcePayload(withIcms({ csosn: '500' }))
  assert.equal(wrongCfop.valid, false)
  assert.match(wrongCfop.missing.join(','), /CSOSN 500.*5405/)
  const input = withIcms({ csosn: '500' })
  input.sale.items[0].product.product_nfe_sales_profiles.cfop = '5405'
  const built = buildNfcePayload(input)
  assert.equal(built.valid, true, JSON.stringify(built.missing))
  const xml = new DefaultXmlBuilder().build(built.nfce)
  assert.match(xml, /<ICMSSN500>/)
  assert.match(xml, /<CSOSN>500<\/CSOSN>/)

  const comRetidoInput = withIcms({
    csosn: '500', baseCalculoSTRetido: 100, aliquotaSTConsumidorFinal: 18, valorSTRetido: 18,
  })
  comRetidoInput.sale.items[0].product.product_nfe_sales_profiles.cfop = '5405'
  const comRetido = buildNfcePayload(comRetidoInput)
  assert.equal(comRetido.valid, true, JSON.stringify(comRetido.missing))
  const xmlRetido = new DefaultXmlBuilder().build(comRetido.nfce)
  assert.match(xmlRetido, /<vBCSTRet>100\.00<\/vBCSTRet>/)
  assert.match(xmlRetido, /<vICMSSTRet>18\.00<\/vICMSSTRet>/)
})

test('CSC ID normalizado: sem zeros à esquerda, 1-6 dígitos, ≠ 0', () => {
  assert.equal(normalizeCscId('000002'), '2')
  assert.equal(normalizeCscId(' 000010 '), '10')
  assert.equal(normalizeCscId('000000'), null)
  assert.equal(normalizeCscId('1234567'), null)
  assert.equal(normalizeCscId('abc'), null)
  assert.equal(normalizeCscId(''), null)
})

test('transporte envia os bytes exatamente como assinados (sem normalizar)', async () => {
  let captured = null
  const httpsRequest = (options, callback) => {
    const request = new EventEmitter()
    request.write = chunk => { captured = { options, body: chunk } }
    request.end = () => {
      const response = new EventEmitter()
      response.statusCode = 200
      callback(response)
      response.emit('data', Buffer.from('<ok/>'))
      response.emit('end')
    }
    request.destroy = () => {}
    return request
  }
  const transport = new VerifiedSefazTransport({ httpsRequest })
  // 'e' + acento combinante (NFD) e BOM: normalizar mudaria os bytes/digest.
  const xml = '\uFEFF<NFe><xNome>Cafe\u0301</xNome></NFe>'
  const result = await transport.send({
    url: 'https://sefaz.example.invalid/ws',
    xml,
    soapAction: 'acao',
    pfx: Buffer.alloc(0),
    password: 'x',
  })
  assert.equal(result.statusCode, 200)
  assert.deepEqual(captured.body, Buffer.from(xml, 'utf-8'))
})

test('timeout do transporte destrói a requisição com Error', async () => {
  let destroyArg = null
  const httpsRequest = () => {
    const request = new EventEmitter()
    request.write = () => {}
    request.end = () => { request.emit('timeout') }
    request.destroy = error => { destroyArg = error }
    return request
  }
  const transport = new VerifiedSefazTransport({ httpsRequest })
  await assert.rejects(
    transport.send({
      url: 'https://sefaz.example.invalid/ws', xml: '<NFe/>',
      soapAction: 'acao', pfx: Buffer.alloc(0), password: 'x',
    }),
    /Tempo esgotado/,
  )
  assert.ok(destroyArg instanceof Error)
  assert.match(destroyArg.message, /Tempo esgotado/)
})

function accessKey65() {
  const base = `212612${CNPJ}65001000000123112345678`
  let sum = 0
  let weight = 2
  for (let index = base.length - 1; index >= 0; index -= 1) {
    sum += Number(base[index]) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  const rest = sum % 11
  return `${base}${rest < 2 ? 0 : 11 - rest}`
}

const certificateOk = () => ({
  valid: true, hasCnpj: true, hasClientAuth: true, cnpj: CNPJ,
})

test('consulta deriva a UF da chave quando a UF vem vazia', async () => {
  const key = accessKey65()
  let providerUf = null
  const result = await consultNfce({
    certificadoBase64: 'fake', certificadoSenha: 'fake',
    accessKey: key,
    signedXml: `<NFe><infNFe Id="NFe${key}"/></NFe>`,
    documentId: DOCUMENT_ID,
    environment: 'homologacao',
    uf: '',
    deps: {
      validateCertificateFn: certificateOk,
      providerFactory: ({ uf }) => {
        providerUf = uf
        return {
          consultarProtocolo: async () => ({
            codigoStatus: '217', motivo: 'NF-e nao consta na base de dados da SEFAZ',
          }),
        }
      },
    },
  })
  assert.equal(providerUf, 'MA')
  assert.equal(result.status, 'transmission_error')
  assert.match(result.message, /não encontrou esta NFC-e/)
  assert.doesNotMatch(result.message, /permanece pendente; consulte novamente antes de retransmitir\.$/)
})

test('consulta com UF inválida ou divergente da chave é erro visível', async () => {
  const key = accessKey65()
  const base = {
    certificadoBase64: 'fake', certificadoSenha: 'fake',
    accessKey: key,
    signedXml: `<NFe><infNFe Id="NFe${key}"/></NFe>`,
    documentId: DOCUMENT_ID,
    environment: 'homologacao',
    deps: { validateCertificateFn: certificateOk, providerFactory: () => ({}) },
  }
  await assert.rejects(consultNfce({ ...base, uf: '55' }), /não é uma UF válida/)
  await assert.rejects(consultNfce({ ...base, uf: 'SP' }), /diverge da UF da chave/)
})

test('consulta denegada: mensagem clara, sem dizer que permanece pendente', async () => {
  const key = accessKey65()
  const result = await consultNfce({
    certificadoBase64: 'fake', certificadoSenha: 'fake',
    accessKey: key,
    signedXml: `<NFe><infNFe Id="NFe${key}"/></NFe>`,
    documentId: DOCUMENT_ID,
    environment: 'homologacao',
    uf: 'MA',
    deps: {
      validateCertificateFn: certificateOk,
      providerFactory: () => ({
        consultarProtocolo: async () => ({
          codigoStatus: '302', motivo: 'Uso Denegado: Irregularidade fiscal do emitente',
        }),
      }),
    },
  })
  assert.equal(result.status, 'denied')
  assert.match(result.message, /DENEGADA/)
  assert.match(result.message, /não pode ser reutilizada nem retransmitida/)
  assert.doesNotMatch(result.message, /permanece pendente/)
})

test('A1 vencido hoje mas válido na autorização antiga não invalida a nota', () => {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048 })
  const certificate = forge.pki.createCertificate()
  certificate.publicKey = keys.publicKey
  certificate.serialNumber = '03'
  // Certificado válido em 2025, vencido "hoje" (2026-12-25 no relógio do teste
  // pode variar; usamos datas fixas no passado para emissão e validade).
  certificate.validity.notBefore = new Date('2025-01-01T00:00:00Z')
  certificate.validity.notAfter = new Date('2025-12-31T23:59:59Z')
  certificate.setSubject([{ name: 'commonName', value: `NF-e test:${CNPJ}` }])
  certificate.setIssuer(certificate.subject.attributes)
  certificate.sign(keys.privateKey, forge.md.sha256.create())

  const series = 1
  const number = 7
  const body = `212512${CNPJ}55${String(series).padStart(3, '0')}${String(number).padStart(9, '0')}112345678`
  let sum = 0
  let weight = 2
  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += Number(body[index]) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  const rest = sum % 11
  const key = `${body}${rest < 2 ? 0 : 11 - rest}`
  const unsignedXml = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${key}" versao="4.00">` +
    `<ide><tpAmb>2</tpAmb><mod>55</mod><serie>${series}</serie><nNF>${number}</nNF>` +
    '<dhEmi>2025-06-01T10:00:00-03:00</dhEmi></ide>' +
    `<emit><CNPJ>${CNPJ}</CNPJ></emit></infNFe></NFe>`
  const signedXml = new DefaultXmlSigner().sign(unsignedXml, {
    pfx: Buffer.alloc(0),
    password: '',
    notAfter: certificate.validity.notAfter,
    privateKey: forge.pki.privateKeyToPem(keys.privateKey),
    certPem: forge.pki.certificateToPem(certificate),
  })
  const signature = verificarAssinatura(signedXml)
  assert.equal(signature.valida, true, signature.motivo)
  const authorizedXml = `<?xml version="1.0"?><nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">` +
    `${signedXml}<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${key}</chNFe>` +
    '<dhRecbto>2025-06-01T10:00:05-03:00</dhRecbto><nProt>123456789012345</nProt>' +
    `<digVal>${signature.digestValue}</digVal><cStat>100</cStat></infProt></protNFe></nfeProc>`

  const result = validateSefazAuthorizationResult({
    signedXml,
    authorizedXml,
    accessKey: key,
    protocol: '123456789012345',
    sefazStatus: '100',
    issuerCnpj: CNPJ,
    series,
    number,
  })
  assert.deepEqual(result, { valid: true })
})
