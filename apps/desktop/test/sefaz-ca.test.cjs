const test = require('node:test')
const assert = require('node:assert/strict')
const tls = require('node:tls')
const { X509Certificate } = require('node:crypto')
const {
  ICP_BRASIL_ROOT_CA_PEMS,
  sefazCaBundle,
  isTlsCertificateError,
  friendlyTlsErrorMessage,
} = require('../src/sefaz-ca.cjs')
const { createVerifiedSefazTransport } = require('../src/fiscal.cjs')

// Fingerprints oficiais das raizes ICP-Brasil (ITI), conferidos na
// instalacao: se alguem trocar o PEM embutido, este teste quebra.
const EXPECTED_FINGERPRINTS = [
  '6E:0B:FF:06:9A:26:99:4C:15:DE:2C:48:88:CC:54:AF:84:88:2E:54:95:B7:FB:F6:6B:E9:CC:FF:EC:74:89:F6', // v10
  'CA:A5:3F:C6:09:1C:69:51:88:7C:97:6E:37:8F:6E:F8:9A:A6:37:7C:55:D9:7B:64:75:42:2B:71:ED:7E:9B:17', // v5
]

test('CA embutida: raizes ICP-Brasil v10 e v5 autenticas e vigentes', () => {
  assert.equal(ICP_BRASIL_ROOT_CA_PEMS.length, 2)
  const fingerprints = ICP_BRASIL_ROOT_CA_PEMS.map(pem => {
    const cert = new X509Certificate(pem)
    assert.match(cert.subject, /Autoridade Certificadora Raiz Brasileira/)
    assert.equal(cert.subject, cert.issuer)
    assert.ok(new Date(cert.validTo) > new Date(), 'raiz vencida')
    return cert.fingerprint256
  })
  assert.deepEqual(fingerprints, EXPECTED_FINGERPRINTS)
})

test('bundle SEFAZ = raizes padrao do Node + ICP-Brasil', () => {
  const bundle = sefazCaBundle()
  assert.equal(bundle.length, tls.rootCertificates.length + 2)
  for (const pem of ICP_BRASIL_ROOT_CA_PEMS) assert.ok(bundle.includes(pem))
  for (const pem of tls.rootCertificates) assert.ok(bundle.includes(pem))
})

test('transport fiscal mantem verificacao TLS ligada e usa a CA embutida', () => {
  const transport = createVerifiedSefazTransport()
  assert.equal(transport.rejectUnauthorized, true)
  assert.deepEqual(transport.ca, sefazCaBundle())
})

test('erro TLS vira mensagem amigavel em pt-BR com detalhe tecnico', () => {
  const error = new Error('unable to get local issuer certificate')
  error.code = 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'
  assert.equal(isTlsCertificateError(error), true)
  const message = friendlyTlsErrorMessage(error)
  assert.match(message, /validar o certificado de seguranca do servidor da SEFAZ/)
  assert.match(message, /detalhe tecnico: unable to get local issuer certificate/)
  assert.equal(friendlyTlsErrorMessage(new Error('ECONNRESET')), null)
})
