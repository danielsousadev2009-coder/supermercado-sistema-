// C9: cadeia ICP-Brasil da atestacao v3 — certificados sinteticos gerados
// localmente; nenhuma SEFAZ, nenhum certificado real.
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const forge = require('node-forge')
const { createFiscalAuthorizationAttestation } = require('../src/fiscal.cjs')

function makeCert({ cn, issuerCn, issuerKey, isCa, keyUsage }) {
  const keys = forge.pki.rsa.generateKeyPair(1024)
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = String(Math.floor(Math.random() * 1e9) + 1)
  cert.validity.notBefore = new Date(Date.now() - 86400000)
  cert.validity.notAfter = new Date(Date.now() + 365 * 86400000)
  cert.setSubject([{ name: 'commonName', value: cn }])
  cert.setIssuer([{ name: 'commonName', value: issuerCn }])
  cert.setExtensions([
    { name: 'basicConstraints', cA: isCa, critical: true },
    ...(keyUsage ? [{ name: 'keyUsage', ...keyUsage, critical: true }] : []),
  ])
  cert.sign(issuerKey || keys.privateKey, forge.md.sha256.create())
  return { cert, keys }
}

function derBase64(cert) {
  return forge.util.encode64(
    forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(),
  )
}

function fingerprint(cert) {
  const digest = forge.md.sha256.create()
  digest.update(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes())
  return digest.digest().toHex().toUpperCase()
}

function buildChain({ leafIssuerCn = 'AC Intermediaria ICP-Brasil' } = {}) {
  const root = makeCert({ cn: 'AC Raiz Teste', issuerCn: 'AC Raiz Teste', isCa: true })
  const intermediate = makeCert({
    cn: 'AC Intermediaria ICP-Brasil', issuerCn: 'AC Raiz Teste',
    issuerKey: root.keys.privateKey, isCa: true,
  })
  const leaf = makeCert({
    cn: 'LOJA TESTE:12345678000195', issuerCn: leafIssuerCn,
    issuerKey: intermediate.keys.privateKey, isCa: false,
    keyUsage: { digitalSignature: true },
  })
  return { root, intermediate, leaf }
}

test('cadeia valida ate raiz confiavel e aceita; raiz desconhecida e recusada', async () => {
  const { verifyCertificateChain } = await import(
    path.join(__dirname, '../../../supabase/functions/nfe-authorized-result/chain.ts')
  )
  const { root, intermediate, leaf } = buildChain()
  const chain = [derBase64(intermediate.cert), derBase64(root.cert)]
  const result = verifyCertificateChain(forge, leaf.cert, chain, {
    trustedRootFingerprints: [fingerprint(root.cert)],
  })
  assert.equal(result.chainLength, 2)
  assert.throws(
    () => verifyCertificateChain(forge, leaf.cert, chain),
    /AC Raiz Brasileira/,
  )
  assert.throws(
    () => verifyCertificateChain(forge, leaf.cert, [derBase64(root.cert)], {
      trustedRootFingerprints: [fingerprint(root.cert)],
    }),
    /incompleta|nao confere|não confere/,
  )
  assert.throws(() => verifyCertificateChain(forge, leaf.cert, []), /sem a cadeia/)
})

test('certificado autoassinado com ICP-Brasil no nome nao passa', async () => {
  const { verifyCertificateChain } = await import(
    path.join(__dirname, '../../../supabase/functions/nfe-authorized-result/chain.ts')
  )
  const fake = makeCert({
    cn: 'LOJA TESTE:12345678000195',
    issuerCn: 'AC Falsa ICP-Brasil',
    isCa: false,
    keyUsage: { digitalSignature: true },
  })
  // Assinado pela propria chave, emissor inventado: sem cadeia real, recusado.
  assert.throws(
    () => verifyCertificateChain(forge, fake.cert, [derBase64(fake.cert)]),
    /incompleta|autoridade|Raiz/,
  )
})

test('atestacao com cadeia vira v3; sem cadeia mantem v2', () => {
  const keys = forge.pki.rsa.generateKeyPair(1024)
  const base = {
    documentId: '11111111-1111-4111-8111-111111111111',
    documentType: 'nfce',
    environment: 'producao',
    accessKey: '2'.repeat(44),
    protocol: '1'.repeat(15),
    sefazStatus: '100',
    authorizedAt: null,
    signedXml: '<NFe/>',
    authorizedXml: '<nfeProc/>',
    danfe: Buffer.from('pdf'),
    qrCode: 'https://example/qr',
    privateKeyPem: forge.pki.privateKeyToPem(keys.privateKey),
  }
  const v3 = createFiscalAuthorizationAttestation({
    ...base, certificateChain: ['Y2VydA=='],
  })
  assert.equal(v3.payload.version, 3)
  assert.deepEqual(v3.payload.certificateChain, ['Y2VydA=='])
  const v2 = createFiscalAuthorizationAttestation(base)
  assert.equal(v2.payload.version, 2)
})
