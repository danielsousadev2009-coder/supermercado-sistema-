const test = require('node:test')
const assert = require('node:assert/strict')
const {
  validateNfeConnectionRequest,
  validateNfeDistributionRequest,
} = require('../src/fiscal.cjs')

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
  const result = validateNfeConnectionRequest(validRequest)

  assert.equal(result.valid, true)
  assert.equal(result.cnpj, validRequest.cnpj)
  assert.equal(result.serie, validRequest.serie)
})

test('rejects missing certificate credentials', () => {
  const result = validateNfeConnectionRequest({
    ...validRequest,
    certificadoSenha: '',
  })

  assert.equal(result.valid, false)
  assert.ok(result.missing.includes('certificadoSenha'))
})

test('rejects production connection tests and unsupported CRT values', () => {
  const production = validateNfeConnectionRequest({
    ...validRequest,
    environment: 'producao',
  })
  const unsupportedCrt = validateNfeConnectionRequest({
    ...validRequest,
    crt: '4',
  })

  assert.equal(production.valid, false)
  assert.equal(unsupportedCrt.valid, false)
})

test('rejects non-Maranhão emitters until their SEFAZ routing is verified', () => {
  const result = validateNfeConnectionRequest({
    ...validRequest,
    uf: 'PI',
  })

  assert.equal(result.valid, false)
  assert.match(result.error, /Maranh/)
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

test('rejects production, unsupported UF, and malformed DFe cursors', () => {
  const base = {
    environment: 'homologacao',
    cnpj: validRequest.cnpj,
    uf: 'MA',
    certificadoBase64: validRequest.certificadoBase64,
    certificadoSenha: validRequest.certificadoSenha,
    ultNSU: '000000000000012',
  }
  const production = validateNfeDistributionRequest({ ...base, environment: 'producao' })
  const unsupportedUf = validateNfeDistributionRequest({ ...base, uf: 'PI' })
  const malformedNsu = validateNfeDistributionRequest({ ...base, ultNSU: '12x' })

  assert.equal(production.valid, false)
  assert.equal(unsupportedUf.valid, false)
  assert.equal(malformedNsu.valid, false)
})
