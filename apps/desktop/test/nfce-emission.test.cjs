const test = require('node:test')
const assert = require('node:assert/strict')
const forge = require('node-forge')
const { DefaultXmlBuilder, DefaultXmlSigner } = require('@brasil-fiscal/nfe')
const { buildNFCeQRCodeUrl } = require('@brasil-fiscal/nfe/dist/shared/helpers/nfce-qrcode')
const { buildNfceHomologationPayload } = require('../src/fiscal.cjs')
const { validateNfeXmlSchema } = require('../src/nfe-signature-diagnostic.cjs')

function payload(overrides = {}) {
  return {
    company: {
      cnpj: '11222333000181',
      legalName: 'Mercado de Teste',
      tradeName: 'Mercado Teste',
      stateRegistration: '123456789',
      street: 'Rua de Teste',
      number: '100',
      neighborhood: 'Centro',
      city: 'Acailandia',
      uf: 'MA',
      postalCode: '65930000',
      municipalityCode: '2100055',
    },
    configuration: {
      environment: 'homologacao',
      crt: 1,
      series: 1,
      number: 12,
    },
    sale: {
      id: 'sale-test',
      number: 'V-12',
      total: 10,
      discount: 0,
      items: [{
        product_id: 'product-test',
        name: 'Produto',
        quantity: 1,
        unit_price: 10,
        total: 10,
        product: {
          unit: 'UN',
          product_nfe_sales_profiles: {
            ncm: '22021000',
            cfop: '5102',
            origin: '0',
            icms: { csosn: '102' },
            pis: { cst: '07' },
            cofins: { cst: '07' },
          },
        },
      }],
      payments: [{ method: 'cash', amount: 10 }],
    },
    ...overrides,
  }
}

function signerCertificate() {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048 })
  const certificate = forge.pki.createCertificate()
  certificate.publicKey = keys.publicKey
  certificate.serialNumber = '01'
  certificate.validity.notBefore = new Date(Date.now() - 60_000)
  certificate.validity.notAfter = new Date(Date.now() + 60 * 60 * 1000)
  certificate.setSubject([{ name: 'commonName', value: 'NFC-e schema test' }])
  certificate.setIssuer(certificate.subject.attributes)
  certificate.sign(keys.privateKey, forge.md.sha256.create())
  return {
    pfx: Buffer.alloc(0),
    password: '',
    notAfter: certificate.validity.notAfter,
    privateKey: forge.pki.privateKeyToPem(keys.privateKey),
    certPem: forge.pki.certificateToPem(certificate),
  }
}

test('builds a model-65 XML with CSC QR Code support and no mandatory consumer address', async () => {
  const result = buildNfceHomologationPayload(payload())

  assert.equal(result.valid, true)
  assert.equal(result.nfe.identificacao.modelo, '65')
  assert.equal(result.nfe.identificacao.tipoImpressao, 4)
  assert.equal(result.nfe.identificacao.consumidorFinal, 1)
  assert.equal(result.nfe.identificacao.presencaComprador, 1)
  assert.equal(result.nfe.destinatario, undefined)

  const xml = new DefaultXmlBuilder().build(result.nfe)
  assert.match(xml, /<mod>65<\/mod>/)
  assert.match(xml, /<tpAmb>2<\/tpAmb>/)
  assert.match(xml, /<CSOSN>102<\/CSOSN>/)
  assert.match(xml, /<CST>07<\/CST>/)
  const signedXml = new DefaultXmlSigner().sign(xml, signerCertificate())
  const accessKey = signedXml.match(/Id="NFe([0-9A-Z]{44})"/)[1]
  const qrCode = buildNFCeQRCodeUrl({
    urlQRCode: 'https://sefaz.example/qrcode',
    chNFe: accessKey,
    tpAmb: '2',
    cDest: '',
    cIdToken: '1',
    csc: '1234567890abcdef',
  })
  const xmlWithQrCode = signedXml.replace(
    '<Signature',
    `<infNFeSupl><qrCode>${qrCode}</qrCode><urlChave>https://sefaz.example/chave</urlChave></infNFeSupl><Signature`,
  )
  const validation = await validateNfeXmlSchema(xmlWithQrCode)
  assert.equal(validation.valid, true, validation.errors.join('; '))
})

test('accepts an optional valid consumer CPF without requiring a full address', () => {
  const sale = payload().sale
  sale.customerCpf = '52998224725'
  const result = buildNfceHomologationPayload({ ...payload(), sale })

  assert.equal(result.valid, true)
  assert.equal(result.nfe.destinatario.cpf, '52998224725')
  assert.equal(result.nfe.destinatario.indicadorIE, 9)
})

test('rejects incomplete tax profiles and invalid payment totals', () => {
  const missingProfile = payload()
  missingProfile.sale.items[0].product.product_nfe_sales_profiles = null
  assert.equal(buildNfceHomologationPayload(missingProfile).valid, false)

  const paymentMismatch = payload()
  paymentMismatch.sale.payments[0].amount = 9
  assert.equal(buildNfceHomologationPayload(paymentMismatch).valid, false)
})

test('builds a model-65 production XML payload with tpAmb 1', () => {
  const production = payload()
  production.configuration.environment = 'producao'
  const result = buildNfceHomologationPayload(production)

  assert.equal(result.valid, true)
  assert.equal(result.nfe.identificacao.modelo, '65')
  assert.equal(result.nfe.identificacao.ambiente, 1)
  assert.match(new DefaultXmlBuilder().build(result.nfe), /<tpAmb>1<\/tpAmb>/)
})
