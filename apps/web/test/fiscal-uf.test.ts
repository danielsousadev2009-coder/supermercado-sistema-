import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BRAZIL_UFS, buildNfceReadiness, isValidUf, resolveUf, suggestIbgeCode, validateIbgeCode,
} from '../src/fiscal-uf.ts'

test('lista tem as 27 UFs e 55 não é UF', () => {
  assert.equal(BRAZIL_UFS.length, 27)
  assert.equal(isValidUf('MA'), true)
  assert.equal(isValidUf('ma'), true)
  assert.equal(isValidUf('55'), false)
  assert.equal(isValidUf(''), false)
})

test('UF salva inválida cai para MA e é sinalizada', () => {
  assert.deepEqual(resolveUf('55'), { uf: 'MA', invalidSavedValue: '55' })
  assert.deepEqual(resolveUf(''), { uf: 'MA', invalidSavedValue: '' })
  assert.deepEqual(resolveUf('sp'), { uf: 'SP', invalidSavedValue: '' })
})

test('IBGE exige 7 dígitos com mensagem clara', () => {
  assert.match(validateIbgeCode(''), /Falta o código IBGE/)
  assert.match(validateIbgeCode('21005'), /você digitou 5/)
  assert.equal(validateIbgeCode('2100055'), '')
})

test('sugestão de IBGE só para Açailândia/MA', () => {
  assert.equal(suggestIbgeCode('Açailandia', 'MA'), '2100055')
  assert.equal(suggestIbgeCode('Açailândia', 'ma'), '2100055')
  assert.equal(suggestIbgeCode('São Luís', 'MA'), '')
  assert.equal(suggestIbgeCode('Açailândia', 'PA'), '')
})

const readyInput = {
  storeDataOk: true,
  uf: 'MA',
  hasCertificate: true,
  cscConfigured: true,
  connectionTested: true,
  ibgeCode: '2100055',
  nfceSeries: '1',
  nfceNextNumber: '1',
  crt: '1',
  taxRegime: 'simples',
  configurationSaved: true,
  unsavedChanges: false,
  enabledInEnvironment: true,
  environmentLabel: 'producao',
}

test('checklist só fica verde com tudo salvo e habilitado', () => {
  const ready = buildNfceReadiness(readyInput)
  assert.equal(ready.every(item => item.ok), true, JSON.stringify(ready))

  const empty = buildNfceReadiness({
    storeDataOk: false, uf: '55', hasCertificate: false,
    cscConfigured: false, connectionTested: false,
  })
  assert.equal(empty.every(item => !item.ok), true, JSON.stringify(empty))
})

test('checklist não fica verde sem CRT, endereço, salvo ou habilitação', () => {
  for (const patch of [
    { crt: '' },
    { crt: '3' },
    { taxRegime: 'mei' },
    { storeDataOk: false },
    { configurationSaved: false },
    { unsavedChanges: true },
    { enabledInEnvironment: false },
    { cscSharedLegacy: true },
    { connectionTested: false },
  ]) {
    const items = buildNfceReadiness({ ...readyInput, ...patch })
    assert.equal(items.every(item => item.ok), false, JSON.stringify(patch))
  }
})

test('checklist confere IBGE contra a UF e teto de numeração', () => {
  const wrongIbge = buildNfceReadiness({ ...readyInput, ibgeCode: '3550308' })
  const ibge = wrongIbge.find(item => item.label.includes('IBGE'))
  assert.equal(ibge.ok, false)
  assert.match(ibge.detail, /não é de um município de MA/)

  const overCeiling = buildNfceReadiness({ ...readyInput, nfceNextNumber: '1000000000' })
  const numbering = overCeiling.find(item => item.label.includes('Série'))
  assert.equal(numbering.ok, false)

  const highButValid = buildNfceReadiness({ ...readyInput, nfceNextNumber: '23796' })
  assert.equal(highButValid.every(item => item.ok), true)
})
