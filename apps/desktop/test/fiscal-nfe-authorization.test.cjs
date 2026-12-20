const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const forge = require('node-forge')
const { verify: verifySignature, webcrypto } = require('node:crypto')
const { DefaultXmlSigner, verificarAssinatura } = require('@brasil-fiscal/nfe')
const {
  createNfeAuthorizationAttestation,
  buildNfePostTransmissionFailure,
  resolveNfeReceiptResult,
  createVerifiedSefazTransport,
  validateNfeAuthorizationResult,
  validateSefazAuthorizationResult,
  createForgeNfeCertificateProvider,
} = require('../src/fiscal.cjs')

const issuerCnpj = '11222333000181'
const series = 1
const number = 7
const authorizationMigration = fs.readFileSync(
  path.resolve(__dirname, '../../../supabase/migrations/202612190025_nfe_authorization_security.sql'),
  'utf8',
)
const emissionGateMigration = fs.readFileSync(
  path.resolve(__dirname, '../../../supabase/migrations/202612190026_nfe_homologation_emission_gate.sql'),
  'utf8',
)
const salesProfileReviewMigration = fs.readFileSync(
  path.resolve(__dirname, '../../../supabase/migrations/202612190027_nfe_sales_profile_review.sql'),
  'utf8',
)
const nfeReservationGuardMigration = fs.readFileSync(
  path.resolve(__dirname, '../../../supabase/migrations/202612200004_nfe_reservation_guard.sql'),
  'utf8',
)
const nfeProtocolFormatMigration = fs.readFileSync(
  path.resolve(__dirname, '../../../supabase/migrations/202612200005_nfe_protocol_format_guard.sql'),
  'utf8',
)
const nfeAuthorizationFunction = fs.readFileSync(
  path.resolve(__dirname, '../../../supabase/functions/nfe-authorized-result/index.ts'),
  'utf8',
)

function accessKey() {
  const body = `21${'2612'}${issuerCnpj}55${String(series).padStart(3, '0')}${String(number).padStart(9, '0')}1${'12345678'}`
  let weight = 2
  let sum = 0
  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += Number(body[index]) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  const remainder = sum % 11
  return `${body}${remainder < 2 ? 0 : 11 - remainder}`
}

function createSignedNfe() {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048 })
  const certificate = forge.pki.createCertificate()
  certificate.publicKey = keys.publicKey
  certificate.serialNumber = '01'
  certificate.validity.notBefore = new Date(Date.now() - 60_000)
  certificate.validity.notAfter = new Date(Date.now() + 60_000)
  certificate.setSubject([{
    name: 'commonName',
    value: `NF-e test:${issuerCnpj}`,
  }])
  certificate.setIssuer(certificate.subject.attributes)
  certificate.sign(keys.privateKey, forge.md.sha256.create())

  const key = accessKey()
  const unsignedXml = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${key}" versao="4.00"><ide><tpAmb>2</tpAmb><mod>55</mod><serie>${series}</serie><nNF>${number}</nNF></ide><emit><CNPJ>${issuerCnpj}</CNPJ></emit></infNFe></NFe>`
  const signedXml = new DefaultXmlSigner().sign(unsignedXml, {
    pfx: Buffer.alloc(0),
    password: '',
    notAfter: certificate.validity.notAfter,
    privateKey: forge.pki.privateKeyToPem(keys.privateKey),
    certPem: forge.pki.certificateToPem(certificate),
  })
  const signature = verificarAssinatura(signedXml)
  assert.equal(signature.valida, true, signature.motivo)
  const certificatePem = forge.pki.certificateToPem(certificate)

  const authorizedXml = status => `<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">${signedXml}<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${key}</chNFe><nProt>123456789012345</nProt><digVal>${signature.digestValue}</digVal><cStat>${status}</cStat></infProt></protNFe></nfeProc>`
  return {
    key,
    signedXml,
    authorizedXml,
    signature,
    privateKeyPem: forge.pki.privateKeyToPem(keys.privateKey),
    certificatePem,
  }
}

function validReceiptResult(fixture, status) {
  return {
    cStat: '104',
    xMotivo: 'Lote processado',
    protocolos: [{
      chaveAcesso: fixture.key,
      cStat: status,
      xMotivo: 'Autorizado o uso da NF-e',
      protocolo: '123456789012345',
      dataRecebimento: '2026-12-19T10:00:00-03:00',
    }],
    xmlProtocolado: { [fixture.key]: fixture.authorizedXml(status) },
  }
}

test('accepts a matching signed NF-e and homologation authorization protocol', () => {
  const fixture = createSignedNfe()
  const result = validateSefazAuthorizationResult({
    signedXml: fixture.signedXml,
    authorizedXml: fixture.authorizedXml('100'),
    accessKey: fixture.key,
    protocol: '123456789012345',
    sefazStatus: '100',
    issuerCnpj,
    series,
    number,
  })

  assert.deepEqual(result, { valid: true })
})

test('accepts cStat 150 through the final authorization validator', () => {
  const fixture = createSignedNfe()
  const result = validateNfeAuthorizationResult({
    autorizada: false,
    codigoStatus: '150',
    xmlAssinado: fixture.signedXml,
    xmlProtocolado: fixture.authorizedXml('150'),
    chaveAcesso: fixture.key,
    protocolo: '123456789012345',
  }, { issuerCnpj, series, number })

  assert.deepEqual(result, { valid: true })
})

test('requires a valid protocol for both authorization statuses', () => {
  const fixture = createSignedNfe()
  for (const status of ['100', '150']) {
    const result = validateNfeAuthorizationResult({
      codigoStatus: status,
      xmlAssinado: fixture.signedXml,
      xmlProtocolado: fixture.authorizedXml(status),
      chaveAcesso: fixture.key,
      protocolo: null,
    }, { issuerCnpj, series, number })

    assert.equal(result.valid, false, `cStat ${status} without a protocol must not authorize`)
    assert.match(result.error, /protocolo ou status/)
  }
})

test('rejects a protocol whose access key diverges from the transmitted NF-e', () => {
  const fixture = createSignedNfe()
  const mismatchedXml = fixture.authorizedXml('150').replace(
    `<chNFe>${fixture.key}</chNFe>`,
    `<chNFe>${fixture.key.slice(0, 43)}0</chNFe>`,
  )
  const result = validateNfeAuthorizationResult({
    codigoStatus: '150',
    xmlAssinado: fixture.signedXml,
    xmlProtocolado: mismatchedXml,
    chaveAcesso: fixture.key,
    protocolo: '123456789012345',
  }, { issuerCnpj, series, number })

  assert.equal(result.valid, false)
  assert.match(result.error, /protocolo da SEFAZ não corresponde/)
})

test('rejects malformed authorization protocol numbers', () => {
  const fixture = createSignedNfe()
  const result = validateNfeAuthorizationResult({
    codigoStatus: '100',
    xmlAssinado: fixture.signedXml,
    xmlProtocolado: fixture.authorizedXml('100'),
    chaveAcesso: fixture.key,
    protocolo: '12345',
  }, { issuerCnpj, series, number })

  assert.equal(result.valid, false)
  assert.match(result.error, /protocolo ou status/)
})

test('rejects disagreement between the authorization status and protocol XML', () => {
  const fixture = createSignedNfe()
  const result = validateNfeAuthorizationResult({
    codigoStatus: '150',
    xmlAssinado: fixture.signedXml,
    xmlProtocolado: fixture.authorizedXml('100'),
    chaveAcesso: fixture.key,
    protocolo: '123456789012345',
  }, { issuerCnpj, series, number })

  assert.equal(result.valid, false)
  assert.match(result.error, /status ou ao conteúdo assinado/)
})

test('requires TLS certificate validation for SEFAZ transport', () => {
  const transport = createVerifiedSefazTransport()
  assert.equal(transport.rejectUnauthorized, true)
})

test('loads PFX material with node-forge without exposing the password or invoking OpenSSL', async () => {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048 })
  const certificate = forge.pki.createCertificate()
  certificate.publicKey = keys.publicKey
  certificate.serialNumber = '02'
  certificate.validity.notBefore = new Date(Date.now() - 60_000)
  certificate.validity.notAfter = new Date(Date.now() + 60_000)
  certificate.setSubject([{ name: 'commonName', value: 'NF-e Teste PFX' }])
  certificate.setIssuer(certificate.subject.attributes)
  certificate.sign(keys.privateKey, forge.md.sha256.create())
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [certificate], 'teste-seguro', {
    algorithm: 'aes256',
  })
  const pfxBase64 = Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary').toString('base64')
  const provider = createForgeNfeCertificateProvider(pfxBase64, 'teste-seguro')
  const loaded = await provider.load()
  assert.equal(Buffer.isBuffer(loaded.pfx), true)
  assert.match(loaded.privateKey, /BEGIN (?:RSA )?PRIVATE KEY/)
  assert.match(loaded.certPem, /BEGIN CERTIFICATE/)
  assert.equal(loaded.password, 'teste-seguro')

  const wrongPassword = createForgeNfeCertificateProvider(pfxBase64, 'senha-incorreta')
  await assert.rejects(
    wrongPassword.load(),
    error => {
      assert.doesNotMatch(error.message, /senha-incorreta|teste-seguro|openssl|pass:/i)
      return true
    },
  )
})

test('rejects SEFAZ rejection statuses as authorization', () => {
  const fixture = createSignedNfe()
  const result = validateSefazAuthorizationResult({
    signedXml: fixture.signedXml,
    authorizedXml: fixture.authorizedXml('302'),
    accessKey: fixture.key,
    protocol: '123456789012345',
    sefazStatus: '302',
    issuerCnpj,
    series,
    number,
  })

  assert.equal(result.valid, false)
  assert.match(result.error, /status de autorização válido/)
})

test('keeps a transmission timeout uncertain and requires consultation before retry', () => {
  const fixture = createSignedNfe()
  const result = buildNfePostTransmissionFailure(
    new Error('ETIMEDOUT após envio'),
    { codigoStatus: '150', xmlAssinado: fixture.signedXml, recibo: '123456789012345' },
    fixture.signedXml,
  )

  assert.equal(result.success, false)
  assert.equal(result.status, 'transmission_error')
  assert.equal(result.accessKey, fixture.key)
  assert.equal(result.signedXml, fixture.signedXml)
  assert.equal(result.receipt, '123456789012345')
  assert.equal(result.numberMayHaveBeenConsumed, true)
  assert.match(result.error, /Consulte esta NF-e antes de tentar novamente/)
})

test('does not treat an unprocessed NF-e receipt as authorized', () => {
  const fixture = createSignedNfe()
  const transmission = { chaveAcesso: fixture.key, recibo: '123456789012345' }
  const result = resolveNfeReceiptResult(transmission, {
    cStat: '105',
    xMotivo: 'Lote em processamento',
    protocolos: [],
    xmlProtocolado: {},
  })

  assert.equal(result.kind, 'pending')
  assert.equal(result.sefazStatus, '105')
  assert.equal(result.receipt, transmission.recibo)
})

test('accepts a receipt authorization only with matching protocol and protocolled XML', () => {
  const fixture = createSignedNfe()
  const transmission = {
    chaveAcesso: fixture.key,
    xmlAssinado: fixture.signedXml,
    recibo: '123456789012345',
  }
  const result = resolveNfeReceiptResult(
    transmission,
    validReceiptResult(fixture, '100'),
    { issuerCnpj, series, number },
  )

  assert.equal(result.kind, 'authorized')
  assert.equal(result.sefazStatus, '100')
  assert.equal(result.protocol, '123456789012345')
  assert.equal(result.xmlProtocolado, fixture.authorizedXml('100'))
})

test('resolves cStat 150 as authorized only with a matching protocol and XML', () => {
  const fixture = createSignedNfe()
  const result = resolveNfeReceiptResult(
    {
      chaveAcesso: fixture.key,
      xmlAssinado: fixture.signedXml,
      recibo: '123456789012345',
    },
    validReceiptResult(fixture, '150'),
    { issuerCnpj, series, number },
  )

  assert.equal(result.kind, 'authorized')
  assert.equal(result.sefazStatus, '150')
  assert.equal(result.protocol, '123456789012345')
})

test('keeps incomplete 100 and 150 receipt responses pending', () => {
  const fixture = createSignedNfe()
  for (const status of ['100', '150']) {
    const response = validReceiptResult(fixture, status)
    response.protocolos[0].protocolo = null
    const result = resolveNfeReceiptResult(
      {
        chaveAcesso: fixture.key,
        xmlAssinado: fixture.signedXml,
        recibo: '123456789012345',
      },
      response,
      { issuerCnpj, series, number },
    )

    assert.equal(result.kind, 'pending', `cStat ${status} without protocol must remain pending`)
  }
})

test('does not resolve a receipt whose protocol key differs from the transmitted key', () => {
  const fixture = createSignedNfe()
  const response = validReceiptResult(fixture, '150')
  response.protocolos[0].chaveAcesso = `${fixture.key.slice(0, 43)}0`
  const result = resolveNfeReceiptResult(
    {
      chaveAcesso: fixture.key,
      xmlAssinado: fixture.signedXml,
      recibo: '123456789012345',
    },
    response,
    { issuerCnpj, series, number },
  )

  assert.equal(result.kind, 'pending')
})

test('recovers a pending transmission after restart when the later receipt confirms cStat 150', () => {
  const fixture = createSignedNfe()
  const persistedTransmission = JSON.parse(JSON.stringify({
    chaveAcesso: fixture.key,
    xmlAssinado: fixture.signedXml,
    recibo: '123456789012345',
  }))
  const recovered = resolveNfeReceiptResult(
    persistedTransmission,
    validReceiptResult(fixture, '150'),
    { issuerCnpj, series, number },
  )

  assert.equal(recovered.kind, 'authorized')
  assert.equal(recovered.sefazStatus, '150')
  assert.equal(recovered.accessKey, fixture.key)
})

test('treats a definitive receipt rejection as rejected, not pending or authorized', () => {
  const fixture = createSignedNfe()
  const accessKey = fixture.key
  const result = resolveNfeReceiptResult(
    { chaveAcesso: accessKey, recibo: '123456789012345' },
    {
      cStat: '104',
      xMotivo: 'Lote processado',
      protocolos: [{
        chaveAcesso: accessKey,
        cStat: '302',
        xMotivo: 'Uso denegado',
        protocolo: '123456789012345',
        xml: '<protNFe/>',
      }],
      xmlProtocolado: {},
    },
  )

  assert.equal(result.kind, 'rejected')
  assert.equal(result.sefazStatus, '302')
})

test('rejects malformed or mismatched authorization fields', () => {
  const fixture = createSignedNfe()
  const invalidKey = validateSefazAuthorizationResult({
    signedXml: fixture.signedXml,
    authorizedXml: fixture.authorizedXml('100'),
    accessKey: `${fixture.key.slice(0, 43)}0`,
    protocol: '123456789012345',
    sefazStatus: '100',
    issuerCnpj,
    series,
    number,
  })
  const invalidStatus = validateSefazAuthorizationResult({
    signedXml: fixture.signedXml,
    authorizedXml: fixture.authorizedXml('100'),
    accessKey: fixture.key,
    protocol: '123456789012345',
    sefazStatus: '999',
    issuerCnpj,
    series,
    number,
  })

  assert.equal(invalidKey.valid, false)
  assert.equal(invalidStatus.valid, false)
})

test('rejects an altered signed NF-e and a protocol with a mismatched digest', () => {
  const fixture = createSignedNfe()
  const alteredXml = fixture.signedXml.replace(issuerCnpj, '11222333000199')
  const alteredSignature = validateSefazAuthorizationResult({
    signedXml: alteredXml,
    authorizedXml: fixture.authorizedXml('100').replace(fixture.signedXml, alteredXml),
    accessKey: fixture.key,
    protocol: '123456789012345',
    sefazStatus: '100',
    issuerCnpj,
    series,
    number,
  })
  const alteredProtocol = validateSefazAuthorizationResult({
    signedXml: fixture.signedXml,
    authorizedXml: fixture.authorizedXml('100').replace(
      `<digVal>${fixture.signature.digestValue}</digVal>`,
      '<digVal>tampered-digest</digVal>',
    ),
    accessKey: fixture.key,
    protocol: '123456789012345',
    sefazStatus: '100',
    issuerCnpj,
    series,
    number,
  })

  assert.equal(alteredSignature.valid, false)
  assert.match(alteredSignature.error, /assinatura da NF-e não é válida/)
  assert.equal(alteredProtocol.valid, false)
  assert.match(alteredProtocol.error, /protocolo da SEFAZ não corresponde/)
})

test('rejects environment, issuer, and reserved number mismatches', () => {
  const fixture = createSignedNfe()
  const otherIssuer = validateSefazAuthorizationResult({
    signedXml: fixture.signedXml,
    authorizedXml: fixture.authorizedXml('100'),
    accessKey: fixture.key,
    protocol: '123456789012345',
    sefazStatus: '100',
    issuerCnpj: '11222333000199',
    series,
    number,
  })
  const otherNumber = validateSefazAuthorizationResult({
    signedXml: fixture.signedXml,
    authorizedXml: fixture.authorizedXml('100'),
    accessKey: fixture.key,
    protocol: '123456789012345',
    sefazStatus: '100',
    issuerCnpj,
    series,
    number: number + 1,
  })
  const production = validateSefazAuthorizationResult({
    signedXml: fixture.signedXml,
    authorizedXml: fixture.authorizedXml('100'),
    accessKey: fixture.key,
    protocol: '123456789012345',
    sefazStatus: '100',
    environment: 'producao',
    issuerCnpj,
    series,
    number,
  })
  const mismatchedXmlEnvironment = validateSefazAuthorizationResult({
    signedXml: fixture.signedXml,
    authorizedXml: fixture.authorizedXml('100').replace(
      '<infProt><tpAmb>2</tpAmb>',
      '<infProt><tpAmb>1</tpAmb>',
    ),
    accessKey: fixture.key,
    protocol: '123456789012345',
    sefazStatus: '100',
    issuerCnpj,
    series,
    number,
  })

  assert.equal(otherIssuer.valid, false)
  assert.equal(otherNumber.valid, false)
  assert.equal(production.valid, false)
  assert.equal(mismatchedXmlEnvironment.valid, false)
})

test('signs the authorization attestation with the local issuer key and binds its payload', async () => {
  const fixture = createSignedNfe()
  const attestation = createNfeAuthorizationAttestation({
    documentId: '01234567-89ab-4cde-8f01-234567890abc',
    accessKey: fixture.key,
    protocol: '123456789012345',
    sefazStatus: '100',
    signedXml: fixture.signedXml,
    authorizedXml: fixture.authorizedXml('100'),
    danfe: Buffer.from('test DANFE'),
    privateKeyPem: fixture.privateKeyPem,
  })
  const publicKeyPem = forge.pki.publicKeyToPem(
    forge.pki.certificateFromPem(fixture.certificatePem).publicKey,
  )
  const publicKeyDer = Buffer.from(
    publicKeyPem.replace(/-----[^-]+-----|\s/g, ''),
    'base64',
  )
  const webPublicKey = await webcrypto.subtle.importKey(
    'spki',
    publicKeyDer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  )

  assert.equal(verifySignature(
    'RSA-SHA256',
    Buffer.from(JSON.stringify(attestation.payload)),
    publicKeyPem,
    Buffer.from(attestation.signature, 'base64'),
  ), true)
  assert.equal(await webcrypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    webPublicKey,
    Buffer.from(attestation.signature, 'base64'),
    Buffer.from(JSON.stringify(attestation.payload)),
  ), true)
  assert.notEqual(verifySignature(
    'RSA-SHA256',
    Buffer.from(JSON.stringify({ ...attestation.payload, sefazStatus: '302' })),
    publicKeyPem,
    Buffer.from(attestation.signature, 'base64'),
  ), true)
})

test('database migration prevents frontend authorization, duplicate keys, and state replay', () => {
  assert.match(authorizationMigration, /create unique index if not exists fiscal_documents_nfe_access_key_unique/)
  assert.match(authorizationMigration, /create unique index if not exists fiscal_documents_nfe_authorized_sale_unique/)
  assert.match(
    authorizationMigration,
    /if v_role = 'service_role' then[\s\S]*?else[\s\S]*?if p_status = 'authorized' then[\s\S]*?verificador servidor/,
  )
  assert.match(authorizationMigration, /v_document\.status <> 'transmitting'/)
  assert.match(authorizationMigration, /drop policy if exists "store managers update fiscal documents"/)
  assert.match(authorizationMigration, /drop policy if exists "store managers delete fiscal documents"/)
})

test('database migration blocks NF-e reservations unless homologation is explicitly enabled', () => {
  assert.match(emissionGateMigration, /new\.document_type = 'nfe'/)
  assert.match(emissionGateMigration, /new\.environment <> 'homologacao'/)
  assert.match(emissionGateMigration, /nfe_enabled = true/)
  assert.match(emissionGateMigration, /nfe_authorization_mode = 'homologacao'/)
  assert.match(emissionGateMigration, /before insert on public\.fiscal_documents/i)
})

test('database migration records CEST applicability and authenticated tax-profile confirmation', () => {
  assert.match(salesProfileReviewMigration, /add column if not exists cest_applicable boolean/)
  assert.match(salesProfileReviewMigration, /add column if not exists tax_confirmed_by uuid references auth\.users\(id\)/)
  assert.match(salesProfileReviewMigration, /new\.tax_confirmed_by <> auth\.uid\(\)/)
  assert.match(salesProfileReviewMigration, /new\.tax_confirmed_at := now\(\)/)
})

test('database reservation blocks a second NFe transmission for authorized or unresolved sales', () => {
  assert.match(nfeReservationGuardMigration, /d\.status = 'authorized'/)
  assert.match(nfeReservationGuardMigration, /d\.status = 'transmitting'/)
  assert.match(nfeReservationGuardMigration, /consulte os documentos fiscais em vez de retransmitir/)
  assert.match(nfeReservationGuardMigration, /consulte a situacao da NF-e antes de tentar novamente/)
})

test('authorization server and database require an exact 15-digit protocol', () => {
  assert.match(nfeAuthorizationFunction, /!\/\^\\d\{15\}\$\/\.test\(payload\.protocol\)/)
  assert.match(nfeProtocolFormatMigration, /protocol is not null and protocol ~ '\^\[0-9\]\{15\}\$'/)
  assert.match(nfeProtocolFormatMigration, /not valid/)
})
