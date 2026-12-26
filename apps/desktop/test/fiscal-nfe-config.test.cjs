const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {
  validateNfeConnectionRequest,
  validateNfeDistributionRequest,
  buildNfeHomologationPayload,
  validateNfeHomologationRequest,
  classifyNfeConnectionError,
  isNfeStatusServiceAvailable,
  buildNfeConnectionDiagnostic,
  NFE_MA_HOMOLOGATION_STATUS_ENDPOINT,
} = require('../src/fiscal.cjs')

test('keeps A1 secrets local and rejects removal/replacement leaks at bridge boundaries', () => {
  const mainSource = [
    '../src/main.cjs',
    '../src/bridge-server.cjs',
  ].map(file => fs.readFileSync(path.resolve(__dirname, file), 'utf8')).join('\n')
  const webSource = fs.readFileSync(
    path.resolve(__dirname, '../../web/src/App.tsx'),
    'utf8',
  )
  const supabaseSource = fs.readFileSync(
    path.resolve(__dirname, '../../../supabase/functions/nfe-authorized-result/index.ts'),
    'utf8',
  )

  assert.match(mainSource, /safeStorage\.encryptString/)
  assert.match(mainSource, /safeStorage\.decryptString/)
  assert.match(mainSource, /nfe-a1\.enc/)
  assert.match(mainSource, /url\.pathname === '\/fiscal\/nfe\/certificate\/clear'/)
  assert.match(mainSource, /O certificado local não pôde ser descriptografado/)
  assert.match(mainSource, /Object\.hasOwn\(body, 'certificateBase64'\)/)
  assert.match(mainSource, /Object\.hasOwn\(body, 'password'\)/)
  assert.match(mainSource, /fs\.promises\.rm\(localNfeCertificatePath\(\), \{ force: true \}\)/)
  assert.match(webSource, /\/fiscal\/nfe\/certificate\/clear/)
  assert.match(webSource, /Remover certificado deste computador/)

  assert.doesNotMatch(webSource, /certificateBase64|certificatePassword|p_certificate_password|fiscal-certificates/)
  assert.doesNotMatch(supabaseSource, /privateKey|private_key|certificatePassword|certificadoSenha/)
})

test('exposes secret-free fiscal RPC wrappers and locks legacy password functions away from API roles', () => {
  const migration = fs.readFileSync(
    path.resolve(__dirname, '../../../supabase/migrations/202612200007_a1_local_only_rpc.sql'),
    'utf8',
  )

  assert.match(migration, /create schema if not exists zenira_private/)
  assert.match(migration, /revoke all on schema zenira_private from public, anon, authenticated, service_role/i)
  assert.match(migration, /revoke all on function zenira_private\.save_fiscal_configuration_vault_legacy[\s\S]*?from public, anon, authenticated, service_role/i)
  assert.match(migration, /revoke all on function zenira_private\.save_nfce_configuration_vault_legacy[\s\S]*?from public, anon, authenticated, service_role/i)
  assert.match(migration, /revoke all on function zenira_private\.save_nfe_connection_profile_vault_legacy[\s\S]*?from public, anon, authenticated, service_role/i)
  assert.match(migration, /notify pgrst, 'reload schema'/i)
  assert.doesNotMatch(migration, /delete\s+from\s+vault\.secrets|vault\.delete_secret/i)
  assert.match(migration, /revoke all on function public\.save_fiscal_configuration[\s\S]*?from public, anon, authenticated, service_role/i)

  for (const functionName of [
    'save_fiscal_configuration',
    'save_nfce_configuration',
    'save_nfe_connection_profile',
  ]) {
    const functionBlock = migration.match(
      new RegExp(`create or replace function public\\.${functionName}\\([\\s\\S]*?\\n\\$\\$;`, 'i'),
    )?.[0]
    assert.ok(functionBlock, `missing safe wrapper for ${functionName}`)
    assert.match(functionBlock, /security definer/i)
    assert.match(functionBlock, /perform zenira_private\./i)
    assert.match(functionBlock, /null\s*\n\s*\);/i)
    assert.doesNotMatch(functionBlock, /certificate_password|vault\.(create|update)_secret/i)
  }
})

test('keeps homologation activation owner-only and production blocked', () => {
  const migration = fs.readFileSync(
    path.resolve(__dirname, '../../../supabase/migrations/202612200006_nfe_homologation_activation.sql'),
    'utf8',
  )
  const webSource = fs.readFileSync(
    path.resolve(__dirname, '../../web/src/App.tsx'),
    'utf8',
  )
  const verification = fs.readFileSync(
    path.resolve(__dirname, '../../../supabase/verification/verify_nfe_homologation_activation.sql'),
    'utf8',
  )

  assert.match(migration, /set_nfe_homologation_enabled\(p_enabled boolean\)/)
  assert.match(migration, /role = 'owner'/)
  assert.match(migration, /v_config\.environment <> 'homologacao'/)
  assert.match(migration, /profile\.tax_confirmed_by is null/)
  assert.match(migration, /nfe_authorization_mode = case when p_enabled then 'homologacao' else 'blocked' end/)
  assert.match(migration, /fiscal_configurations_nfe_nature_operation_length_check/)
  assert.match(migration, /nfe_enabled = false/)
  assert.match(migration, /nfe_nature_operation/)
  assert.doesNotMatch(migration, /set\s+environment\s*=\s*'producao'/i)
  // Interface sem NF-e modelo 55 (pedido do Daniel): a ativação de
  // homologação da NF-e saiu da tela; a NFC-e continua com ativação própria.
  assert.doesNotMatch(webSource, /set_nfe_homologation_enabled/)
  assert.doesNotMatch(webSource, /Habilitar somente homologação/)
  assert.doesNotMatch(webSource, /NF-e 55/)
  assert.match(webSource, /set_nfce_emission_enabled/)
  assert.match(webSource, /Conexão e Banco de Dados/)
  assert.match(webSource, /não aplica migrations/i)
  assert.match(verification, /reserve_nfe_homologation_document/)
  assert.match(verification, /fiscal_documents_nfe_authorized_protocol_format_check/)
  assert.match(verification, /guard_nfe_homologation_emission/)
  assert.match(webSource, /const installationSteps:[\s\S]*?\n\]/)
  assert.equal((webSource.match(/\{ title: '[^']+', description:/g) || []).length, 12)
})

const validRequest = {
  environment: 'homologacao',
  cnpj: '11222333000181',
  certificadoBase64: 'certificate-data',
  certificadoSenha: 'password',
  razaoSocial: 'Mercado de Teste',
  uf: 'MA',
  municipio: 'Açailândia',
  codigoMunicipio: '2100055',
  cep: '65930000',
  logradouro: 'Rua de Teste',
  numero: '100',
  bairro: 'Centro',
  crt: '3',
  serie: '1',
  numeroNf: 1,
}

test('allows NF-e connection setup without CSC', () => {
  const result = validateNfeConnectionRequest({
    environment: 'homologacao',
    cnpj: validRequest.cnpj,
    uf: 'MA',
  })

  assert.equal(result.valid, true)
  assert.equal(result.cnpj, validRequest.cnpj)
  assert.equal(result.environment, 'homologacao')
  assert.equal(Object.hasOwn(result, 'serie'), false)
  assert.equal(Object.hasOwn(result, 'numeroNf'), false)
})

test('rejects invalid CNPJ, production environment, and non-MA routing in connection diagnostics', () => {
  const invalidCnpj = validateNfeConnectionRequest({
    environment: 'homologacao',
    cnpj: '00000000000000',
    uf: 'MA',
  })
  const production = validateNfeConnectionRequest({
    environment: 'producao',
    cnpj: validRequest.cnpj,
    uf: 'MA',
  })
  const unsupportedUf = validateNfeConnectionRequest({
    environment: 'homologacao',
    cnpj: validRequest.cnpj,
    uf: 'PI',
  })

  assert.equal(invalidCnpj.valid, false)
  assert.equal(production.valid, false)
  assert.equal(unsupportedUf.valid, false)
})

test('resolves Maranhão homologation status endpoint and interprets cStat 107 only as service availability', () => {
  assert.equal(
    NFE_MA_HOMOLOGATION_STATUS_ENDPOINT,
    'https://hom.sefazvirtual.fazenda.gov.br/NFeStatusServico4/NFeStatusServico4.asmx',
  )
  assert.equal(isNfeStatusServiceAvailable({ cStat: '107', emOperacao: true }), true)
  assert.equal(isNfeStatusServiceAvailable({ cStat: '108', emOperacao: false }), false)
  assert.equal(isNfeStatusServiceAvailable({ cStat: '107', emOperacao: false }), false)
})

test('classifies connection failures and marks the diagnostic as side-effect free', () => {
  assert.equal(classifyNfeConnectionError({ code: 'ENOTFOUND' }), 'network')
  assert.equal(classifyNfeConnectionError({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' }), 'tls')
  assert.equal(classifyNfeConnectionError(new Error('Invalid PFX password')), 'certificate')
  const diagnostic = buildNfeConnectionDiagnostic({
    certificateStatus: 'valid',
    tlsStatus: 'connected',
    serviceStatus: 'available',
    sefazStatus: '107',
  })
  assert.equal(diagnostic.endpoint, NFE_MA_HOMOLOGATION_STATUS_ENDPOINT)
  assert.equal(diagnostic.checks.find(check => check.name === 'Credenciamento NF-e 55').status, 'not_verified')
  assert.deepEqual(diagnostic.sideEffects, {
    nfeTransmitted: false,
    numberReserved: false,
    fiscalDataChanged: false,
    authorizationChanged: false,
  })
})

test('allows homologation DFe sync without CSC and normalizes its NSU cursor', () => {
  const result = validateNfeDistributionRequest({
    environment: 'homologacao',
    cnpj: validRequest.cnpj,
    uf: 'MA',
    certificadoBase64: validRequest.certificadoBase64,
    certificadoSenha: validRequest.certificadoSenha,
    ultNSU: '12',
  })

  assert.equal(result.valid, true)
  assert.equal(result.ultNSU, '000000000000012')
})

test('Fase 2: DF-e em produção exige confirmação; UF e cursor validados', () => {
  const base = {
    environment: 'homologacao',
    cnpj: validRequest.cnpj,
    uf: 'MA',
    certificadoBase64: validRequest.certificadoBase64,
    certificadoSenha: validRequest.certificadoSenha,
    ultNSU: '000000000000012',
  }
  const production = validateNfeDistributionRequest({ ...base, environment: 'producao' })
  const productionConfirmed = validateNfeDistributionRequest({
    ...base, environment: 'producao', productionConfirmed: true,
  })
  const invalidUf = validateNfeDistributionRequest({ ...base, uf: 'M' })
  const malformedNsu = validateNfeDistributionRequest({ ...base, ultNSU: '12x' })

  assert.equal(production.valid, false)
  assert.match(production.error, /confirmação explícita/)
  assert.equal(productionConfirmed.valid, true)
  assert.equal(invalidUf.valid, false)
  assert.equal(malformedNsu.valid, false)
})

function homologationSale(profile) {
  return {
    sale: {
      number: 'TEST-001',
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
          product_nfe_sales_profiles: profile,
        },
      }],
      payments: [{ method: 'cash', amount: 100 }],
    },
    company: {
      cnpj: validRequest.cnpj,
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
      series: 1,
      number: 1,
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
  }
}

test('builds a homologation sale from its independent sales-tax profile and calculates taxes', () => {
  const input = homologationSale({
    ncm: '22021000',
    cfop: '5102',
    origin: '0',
    icms: { cst: '00', aliquota: 18 },
    pis: { cst: '01', aliquota: 1.65 },
    cofins: { cst: '01', aliquota: 7.6 },
  })

  const result = buildNfeHomologationPayload(input)

  assert.equal(result.valid, true)
  assert.equal(result.nfe.produtos[0].icms.baseCalculo, 100)
  assert.equal(result.nfe.produtos[0].icms.valor, 18)
  assert.equal(result.nfe.produtos[0].pis.valor, 1.65)
  assert.equal(result.nfe.produtos[0].cofins.valor, 7.6)
  assert.equal(validateNfeHomologationRequest({
    environment: 'homologacao',
    crt: 3,
    nfe: result.nfe,
  }).valid, true)
})

test('calculates PIS and COFINS per unit without requiring purchase-tax fallback', () => {
  const input = homologationSale({
    ncm: '22021000',
    cfop: '5102',
    origin: '0',
    icms: { cst: '00', aliquota: 18 },
    pis: { cst: '03', aliquotaPorUnidade: 0.1 },
    cofins: { cst: '03', aliquotaPorUnidade: 0.2 },
  })

  const result = buildNfeHomologationPayload(input)

  assert.equal(result.valid, true)
  assert.equal(result.nfe.produtos[0].pis.quantidade, 1)
  assert.equal(result.nfe.produtos[0].pis.valor, 0.1)
  assert.equal(result.nfe.produtos[0].cofins.quantidade, 1)
  assert.equal(result.nfe.produtos[0].cofins.valor, 0.2)
})

test('does not use legacy purchase fiscal data when the sales profile is absent', () => {
  const input = homologationSale(null)
  input.sale.items[0].product.product_fiscal = {
    ncm: '22021000',
    cfop: '5102',
    tax_status: '00',
    tax_rate: 18,
  }

  const result = buildNfeHomologationPayload(input)

  assert.equal(result.valid, false)
  assert.ok(result.missing.includes('Produto de teste: perfil fiscal da venda'))
})

test('reports exact missing sales-tax codes rather than inferring them', () => {
  const input = homologationSale({
    ncm: '22021000',
    cfop: '5102',
    origin: '0',
    icms: {},
    pis: {},
    cofins: {},
  })

  const result = buildNfeHomologationPayload(input)

  assert.equal(result.valid, false)
  assert.ok(result.missing.some(field => field.includes('ICMS.cst conforme CRT 3')))
  assert.ok(result.missing.some(field => field.includes('PIS.cst')))
  assert.ok(result.missing.some(field => field.includes('COFINS.cst')))
})

test('rejects ICMS code from a different CRT instead of substituting it', () => {
  const input = homologationSale({
    ncm: '22021000',
    cfop: '5102',
    origin: '0',
    icms: { csosn: '102' },
    pis: { cst: '07' },
    cofins: { cst: '07' },
  })

  const result = buildNfeHomologationPayload(input)

  assert.equal(result.valid, false)
  assert.match(result.missing.join(','), /CRT 3 usa CST do ICMS.*CSOSN 102/)
})

test('calculates tax bases after allocating the sale discount', () => {
  const input = homologationSale({
    ncm: '22021000',
    cfop: '5102',
    origin: '0',
    icms: { cst: '00', aliquota: 18 },
    pis: { cst: '01', aliquota: 1.65 },
    cofins: { cst: '01', aliquota: 7.6 },
  })
  input.sale.discount = 10
  input.sale.total = 90
  input.sale.payments[0].amount = 90

  const result = buildNfeHomologationPayload(input)

  assert.equal(result.valid, true)
  assert.equal(result.nfe.produtos[0].valorDesconto, 10)
  assert.equal(result.nfe.produtos[0].icms.baseCalculo, 90)
  assert.equal(result.nfe.produtos[0].icms.valor, 16.2)
})
