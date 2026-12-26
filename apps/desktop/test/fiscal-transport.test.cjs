const test = require('node:test')
const assert = require('node:assert/strict')
const {
  installAuthorizationTransportInterceptor,
  emitNfce,
  buildNfcePayload,
} = require('../src/fiscal.cjs')

const CNPJ = '11222333000181'
const DOCUMENT_ID = '123e4567-e89b-42d3-a456-426614174000'
const ACCESS_KEY = '21261211222333000181650010000001231123456780'
const SIGNED_XML = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${ACCESS_KEY}" versao="4.00"></infNFe>` +
  `<infNFeSupl><qrCode>https://www.hom.nfce.sefaz.ma.gov.br/portal/consultarNFCe.jsp?p=${ACCESS_KEY}|2|2|1|HASH</qrCode>` +
  '<urlChave>https://www.sefaz.ma.gov.br/nfce/consulta</urlChave></infNFeSupl></NFe>'
const STATUS_XML = '<soap:Envelope><soap:Body><nfeDadosMsg>' +
  '<consStatServ versao="4.00"><tpAmb>2</tpAmb><cUF>21</cUF><xServ>STATUS</xServ></consStatServ>' +
  '</nfeDadosMsg></soap:Body></soap:Envelope>'
const CONSULT_XML = '<soap:Envelope><soap:Body><nfeDadosMsg>' +
  `<consSitNFe versao="4.00"><tpAmb>2</tpAmb><xServ>CONSULTAR</xServ><chNFe>${ACCESS_KEY}</chNFe></consSitNFe>` +
  '</nfeDadosMsg></soap:Body></soap:Envelope>'

function fakeTransport(responder) {
  const calls = []
  return {
    calls,
    async send(request) {
      calls.push(request)
      return responder ? responder(request) : { xml: '<ret/>' }
    },
  }
}

test('C11: status e consulta passam intactos pelo interceptador', async () => {
  const transport = fakeTransport()
  let verified = 0
  installAuthorizationTransportInterceptor(transport, {
    verifySignedXml: async () => { verified += 1; return { valid: true } },
    requireQrCode: true,
    modelLabel: 'NFC-e',
  })
  const statusRequest = {
    url: 'https://sefaz.invalid/NFeStatusServico4',
    soapAction: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4/nfeStatusServicoNF',
    xml: STATUS_XML,
    pfx: Buffer.from('pfx'),
    password: 'segredo-local',
  }
  const consultRequest = { ...statusRequest, xml: CONSULT_XML }
  await transport.send(statusRequest)
  await transport.send(consultRequest)
  assert.equal(verified, 0)
  assert.equal(transport.calls[0], statusRequest)
  assert.equal(transport.calls[1], consultRequest)
  assert.equal(transport.calls[0].xml, STATUS_XML)
  assert.equal(transport.calls[0].password, 'segredo-local')
})

test('C11/A15: autorizacao verifica, persiste e so entao envia o request original', async () => {
  const transport = fakeTransport()
  const events = []
  const state = installAuthorizationTransportInterceptor(transport, {
    verifySignedXml: async signedXml => {
      events.push('verify')
      assert.equal(signedXml, SIGNED_XML)
      return { valid: true }
    },
    onSignedXml: async ({ signedXml, accessKey, qrCode }) => {
      events.push('persist')
      assert.equal(signedXml, SIGNED_XML)
      assert.equal(accessKey, ACCESS_KEY)
      assert.match(qrCode, /hom\.nfce\.sefaz\.ma\.gov\.br/)
      assert.equal(transport.calls.length, 0)
    },
    requireQrCode: true,
    modelLabel: 'NFC-e',
  })
  const request = {
    url: 'https://sefaz.invalid/NFCeAutorizacao4',
    soapAction: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4/nfeAutorizacaoLote',
    xml: `<soap:Envelope><soap:Body><enviNFe>${SIGNED_XML}</enviNFe></soap:Body></soap:Envelope>`,
    pfx: Buffer.from('pfx'),
    password: 'segredo-local',
  }
  await transport.send(request)
  assert.deepEqual(events, ['verify', 'persist'])
  assert.equal(transport.calls[0], request)
  assert.equal(state.authorizationAttempted, true)
  assert.equal(state.signedXml, SIGNED_XML)
})

test('C11: verificacao invalida ou persistencia falha bloqueia antes do envio', async () => {
  const invalidTransport = fakeTransport()
  installAuthorizationTransportInterceptor(invalidTransport, {
    verifySignedXml: async () => ({ valid: false, error: 'assinatura divergente' }),
    requireQrCode: true,
    modelLabel: 'NFC-e',
  })
  await assert.rejects(
    invalidTransport.send({ xml: `<enviNFe>${SIGNED_XML}</enviNFe>` }),
    /bloqueado antes da transmissão/,
  )
  assert.equal(invalidTransport.calls.length, 0)

  const persistTransport = fakeTransport()
  const state = installAuthorizationTransportInterceptor(persistTransport, {
    verifySignedXml: async () => ({ valid: true }),
    onSignedXml: async () => { throw new Error('banco indisponivel') },
    requireQrCode: true,
    modelLabel: 'NFC-e',
  })
  await assert.rejects(
    persistTransport.send({ xml: `<enviNFe>${SIGNED_XML}</enviNFe>` }),
    /banco indisponivel/,
  )
  assert.equal(persistTransport.calls.length, 0)
  assert.equal(state.authorizationAttempted, false)
})

function nfcePayload() {
  const built = buildNfcePayload({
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
            tax_confirmed_by: 'contador',
            tax_confirmed_at: '2026-12-25T00:00:00.000Z',
            icms: { csosn: '102' },
            pis: { cst: '49', aliquota: 0 },
            cofins: { cst: '49', aliquota: 0 },
          },
        },
      }],
      payments: [{ method: 'cash', amount: 100 }],
    },
    company: {
      cnpj: CNPJ,
      legalName: 'Mercado de Teste LTDA',
      stateRegistration: '123456789',
      street: 'Rua de Teste',
      number: '100',
      neighborhood: 'Centro',
      city: 'Acailandia',
      municipalityCode: '2100055',
      uf: 'MA',
      postalCode: '65930000',
    },
    configuration: { environment: 'homologacao', crt: 1, series: 1, number: 123 },
    recipient: {},
  })
  assert.equal(built.valid, true, JSON.stringify(built.missing))
  return built.nfce
}

test('C11: emitNfce executa status pelo mesmo transporte sem quebrar nem consumir numero', async () => {
  const transport = fakeTransport(request => ({
    xml: request.xml.includes('consStatServ')
      ? '<retConsStatServ><cStat>107</cStat></retConsStatServ>'
      : '<retEnviNFe><cStat>100</cStat></retEnviNFe>',
  }))
  const persisted = []
  const result = await emitNfce({
    nfce: nfcePayload(),
    documentId: DOCUMENT_ID,
    environment: 'homologacao',
    productionConfirmed: false,
    uf: 'MA',
    cscId: '1',
    csc: 'csc-de-teste-123',
    certificadoBase64: 'ZmFrZQ==',
    certificadoSenha: 'senha',
    cnpj: CNPJ,
    deps: {
      validateCertificateFn: () => ({ valid: true, hasCnpj: true, hasClientAuth: true, cnpj: CNPJ }),
      transportFactory: () => transport,
      verifySignedXmlFn: async () => ({ valid: true }),
      onSignedXml: async data => { persisted.push(data) },
      // Simula a biblioteca: status e autorizacao pelo MESMO transport.send.
      providerFactory: ({ transport: providerTransport }) => ({
        async statusServico() {
          await providerTransport.send({ url: 'https://sefaz.invalid/status', xml: STATUS_XML })
          return { cStat: '107', xMotivo: 'Servico em Operacao', emOperacao: true }
        },
        async transmitir() {
          await providerTransport.send({
            url: 'https://sefaz.invalid/autorizacao',
            xml: `<enviNFe>${SIGNED_XML}</enviNFe>`,
          })
          const error = new Error('Rejeicao simulada')
          error.name = 'SefazRejectError'
          error.cStat = '539'
          throw error
        },
      }),
    },
  })
  assert.equal(result.status, 'rejected')
  assert.equal(result.numberMayHaveBeenConsumed, false)
  assert.equal(result.accessKey, ACCESS_KEY)
  assert.equal(transport.calls.length, 2)
  assert.equal(persisted.length, 1)
  assert.equal(persisted[0].accessKey, ACCESS_KEY)
})

test('C11: falha no status nao transmite nem consome numeracao', async () => {
  const result = await emitNfce({
    nfce: nfcePayload(),
    documentId: DOCUMENT_ID,
    environment: 'homologacao',
    productionConfirmed: false,
    uf: 'MA',
    cscId: '1',
    csc: 'csc-de-teste-123',
    certificadoBase64: 'ZmFrZQ==',
    certificadoSenha: 'senha',
    cnpj: CNPJ,
    deps: {
      validateCertificateFn: () => ({ valid: true, hasCnpj: true, hasClientAuth: true, cnpj: CNPJ }),
      transportFactory: () => fakeTransport(),
      verifySignedXmlFn: async () => ({ valid: true }),
      providerFactory: () => ({
        async statusServico() { throw new Error('timeout de rede') },
        async transmitir() { throw new Error('nao deveria transmitir') },
      }),
    },
  })
  assert.equal(result.status, 'sefaz_unavailable')
  assert.equal(result.numberMayHaveBeenConsumed, false)
})
