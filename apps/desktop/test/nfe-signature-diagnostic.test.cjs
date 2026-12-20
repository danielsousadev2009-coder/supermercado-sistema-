const test = require('node:test')
const assert = require('node:assert/strict')
const forge = require('node-forge')
const {
  signNfeXmlDiagnostic,
  testLocalCertificateSignature,
  verifyNfeSignatureDiagnostic,
} = require('../src/nfe-signature-diagnostic.cjs')
const { buildNfeHomologationPayload } = require('../src/fiscal.cjs')

const issuerCnpj = '11222333000181'
const series = 1
const number = 17

function homologationNfe(ibsCbs) {
  const result = buildNfeHomologationPayload({
    sale: {
      number: 'LOCAL-DIAGNOSTIC',
      subtotal: 100,
      discount: 0,
      total: 100,
      items: [{
        product_id: 'diagnostic-product',
        name: 'Produto de teste',
        quantity: 1,
        unit_price: 100,
        total: 100,
        product: {
          unit: 'UN',
          product_nfe_sales_profiles: {
            ncm: '22021000',
            cfop: '5102',
            origin: '0',
            icms: { cst: '00', aliquota: 18 },
            pis: { cst: '01', aliquota: 1.65 },
            cofins: { cst: '01', aliquota: 7.6 },
            ...(ibsCbs ? { ibs_cbs: ibsCbs } : {}),
          },
        },
      }],
      payments: [{ method: 'cash', amount: 100 }],
    },
    company: {
      cnpj: issuerCnpj,
      legalName: 'Emitente de Teste',
      stateRegistration: '123456789',
      street: 'Rua de Teste',
      number: '100',
      neighborhood: 'Centro',
      city: 'Acailandia',
      municipalityCode: '2100055',
      uf: 'MA',
      postalCode: '65930000',
    },
    configuration: {
      environment: 'homologacao',
      crt: '3',
      series,
      number,
      naturezaOperacao: 'Venda de mercadoria',
      consumidorFinal: '1',
      presencaComprador: '1',
    },
    recipient: {
      document: '52998224725',
      name: 'Destinatario de Teste',
      indicatorIe: '9',
      street: 'Rua do Teste',
      number: '200',
      neighborhood: 'Centro',
      municipalityCode: '2100055',
      city: 'Acailandia',
      uf: 'MA',
      postalCode: '65930000',
    },
  })

  assert.equal(result.valid, true, result.missing?.join(', '))
  return result.nfe
}

function testSignerMaterial() {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048 })
  const certificate = forge.pki.createCertificate()
  certificate.publicKey = keys.publicKey
  certificate.serialNumber = '01'
  certificate.validity.notBefore = new Date(Date.now() - 60_000)
  certificate.validity.notAfter = new Date(Date.now() + 60 * 60 * 1000)
  certificate.setSubject([{
    name: 'commonName',
    value: `NF-e test:${issuerCnpj}`,
  }])
  certificate.setIssuer(certificate.subject.attributes)
  certificate.sign(keys.privateKey, forge.md.sha256.create())
  const certificateDer = Buffer.from(
    forge.asn1.toDer(forge.pki.certificateToAsn1(certificate)).getBytes(),
    'binary',
  )

  return {
    privateKey: forge.pki.privateKeyToPem(keys.privateKey),
    certPem: forge.pki.certificateToPem(certificate),
    certificateSha256: require('node:crypto')
      .createHash('sha256')
      .update(certificateDer)
      .digest('hex'),
  }
}

function testPfx() {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048 })
  const certificate = forge.pki.createCertificate()
  certificate.publicKey = keys.publicKey
  certificate.serialNumber = '02'
  certificate.validity.notBefore = new Date(Date.now() - 60_000)
  certificate.validity.notAfter = new Date(Date.now() + 60 * 60 * 1000)
  certificate.setSubject([{ name: 'commonName', value: 'Local signing test' }])
  certificate.setIssuer(certificate.subject.attributes)
  certificate.sign(keys.privateKey, forge.md.sha256.create())
  const p12 = forge.pkcs12.toPkcs12Asn1(
    keys.privateKey,
    certificate,
    'test-only-password',
    { algorithm: '3des', count: 1 },
  )
  return forge.util.encode64(forge.asn1.toDer(p12).getBytes())
}

async function signedDiagnostic() {
  return signNfeXmlDiagnostic({
    nfe: homologationNfe(),
    expectedCnpj: issuerCnpj,
    environment: 'homologacao',
    signerMaterial: testSignerMaterial(),
  })
}

test('signs and verifies a local challenge without returning key or signature material', () => {
  const result = testLocalCertificateSignature({
    certificateBase64: testPfx(),
    certificatePassword: 'test-only-password',
  })

  assert.equal(result.success, true, result.error)
  assert.equal(result.algorithm, 'RSA-SHA256')
  assert.match(result.challengeSha256, /^[a-f0-9]{64}$/)
  assert.equal(Object.hasOwn(result, 'privateKey'), false)
  assert.equal(Object.hasOwn(result, 'signature'), false)
})

test('reports local signing as blocked when the A1 password is wrong', () => {
  const result = testLocalCertificateSignature({
    certificateBase64: testPfx(),
    certificatePassword: 'wrong-password',
  })

  assert.equal(result.success, false)
  assert.match(result.error, /chave privada/)
})

test('generates, validates, signs, and verifies a local NF-e diagnostic without side effects', async () => {
  const result = await signedDiagnostic()

  assert.equal(result.success, true, result.error)
  assert.equal(result.environment, 'homologacao')
  assert.equal(result.transmitted, false)
  assert.equal(result.numberReserved, false)
  assert.equal(result.authorizationStateChanged, false)
  assert.match(result.accessKey, /^\d{44}$/)
  assert.ok(result.steps.some(step => step.stage === 'Validação XSD NF-e 4.00' && step.status === 'passed'))
  assert.ok(result.steps.some(step => step.stage === 'Verificação criptográfica da assinatura' && step.status === 'passed'))
})

test('validates the PL_010i v1.02 competence field for IBS/CBS credit transfer', async () => {
  const result = await signNfeXmlDiagnostic({
    nfe: homologationNfe({
      cst: '000',
      cClassTrib: '000001',
      transferenciaCredito: {
        competencia: '2026-12',
        valorIbs: 0.01,
        valorCbs: 0.01,
      },
    }),
    expectedCnpj: issuerCnpj,
    environment: 'homologacao',
    signerMaterial: testSignerMaterial(),
  })

  assert.equal(result.success, true, result.error)
  assert.match(result.signedXml, /<competApur>2026-12<\/competApur>/)
  assert.ok(result.steps.some(step =>
    step.stage === 'Validação XSD NF-e 4.00' && step.status === 'passed',
  ))
})

test('rejects XML that is not a valid NF-e 4.00 document', async () => {
  const result = await verifyNfeSignatureDiagnostic({
    signedXml: '<NFe><infNFe /></NFe>',
    expectedCnpj: issuerCnpj,
  })

  assert.equal(result.valid, false)
  assert.match(result.steps.at(-1).stage, /XSD NF-e 4.00/)
})

test('rejects an invalid XML digital signature', async () => {
  const diagnostic = await signedDiagnostic()
  assert.equal(diagnostic.success, true, diagnostic.error)
  const tamperedXml = diagnostic.signedXml.replace(
    /(<SignatureValue>)([^<])/,
    (_, prefix, firstCharacter) => `${prefix}${firstCharacter === 'A' ? 'B' : 'A'}`,
  )
  const result = await verifyNfeSignatureDiagnostic({
    signedXml: tamperedXml,
    expectedCnpj: issuerCnpj,
    expectedEnvironment: 'homologacao',
    expectedSeries: series,
    expectedNumber: number,
    expectedCertificateSha256: diagnostic.certificateSha256,
  })

  assert.equal(result.valid, false)
  assert.ok(result.steps.some(step =>
    step.stage === 'Verificação criptográfica da assinatura' && step.status === 'failed',
  ))
})

test('rejects a locally altered XML file using the original SHA-256', async () => {
  const diagnostic = await signedDiagnostic()
  assert.equal(diagnostic.success, true, diagnostic.error)
  const result = await verifyNfeSignatureDiagnostic({
    signedXml: `${diagnostic.signedXml}\n`,
    expectedSha256: diagnostic.sha256,
    expectedCnpj: issuerCnpj,
  })

  assert.equal(result.valid, false)
  assert.equal(result.steps.at(-1).stage, 'Integridade do arquivo')
  assert.match(result.error, /alterado/)
})
