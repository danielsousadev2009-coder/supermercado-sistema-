import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkCep,
  checkConsumerDocument,
  checkCnpj,
  checkCscCode,
  checkCscId,
  checkIbge,
  checkNfceNextNumber,
  checkNfceSeries,
  checkStateRegistration,
  checkUf,
} from '../src/fiscal-field-checks.ts'

test('UF confere na hora: MA certo, 55 errado com o motivo exato', () => {
  assert.equal(checkUf('MA').ok, true)
  assert.match(checkUf('MA').message, /UF certa: MA/)
  assert.equal(checkUf('55').ok, false)
  assert.match(checkUf('55').message, /não é uma UF/)
  assert.equal(checkUf('').ok, false)
})

test('IBGE confere enquanto digita, contando os números', () => {
  assert.equal(checkIbge('2100055').ok, true)
  assert.equal(checkIbge('210005').ok, false)
  assert.match(checkIbge('210005').message, /você digitou 6/)
  assert.equal(checkIbge('').ok, false)
})

test('CNPJ confere tamanho e dígito verificador enquanto digita', () => {
  assert.equal(checkCnpj('').ok, false)
  assert.match(checkCnpj('11222333').message, /você digitou 8/)
  assert.equal(checkCnpj('11222333000181').ok, true)
  assert.equal(checkCnpj('11222333000182').ok, false)
  assert.match(checkCnpj('11222333000182').message, /dígito verificador/)
})

test('IE e CEP conferem na hora', () => {
  assert.equal(checkStateRegistration('12.345.678-9').ok, true)
  assert.equal(checkStateRegistration('').ok, false)
  assert.equal(checkStateRegistration('123').ok, false)
  assert.equal(checkCep('65930000').ok, true)
  assert.match(checkCep('65930').message, /você digitou 5/)
  assert.equal(checkCep('').ok, false)
})

test('série e próximo número da NFC-e conferem na hora', () => {
  assert.equal(checkNfceSeries('1').ok, true)
  assert.equal(checkNfceSeries('0').ok, false)
  assert.equal(checkNfceSeries('1000').ok, false)
  assert.equal(checkNfceSeries('').ok, false)
  assert.equal(checkNfceNextNumber('23796').ok, true)
  assert.equal(checkNfceNextNumber('0').ok, false)
  assert.equal(checkNfceNextNumber('').ok, false)
})

test('CSC ID pequeno certo; textão no ID avisa que trocou os campos', () => {
  assert.equal(checkCscId('2').ok, true)
  assert.equal(checkCscId('').ok, false)
  assert.equal(checkCscId('abc').ok, false)
  const swapped = checkCscId('12345678901234567890')
  assert.equal(swapped.ok, false)
  assert.match(swapped.message, /número pequeno/)
})

test('código CSC confere o tamanho sem mostrar o código', () => {
  assert.equal(checkCscCode('').ok, false)
  assert.equal(checkCscCode('123').ok, false)
  const filled = checkCscCode('codigo-secreto-comprido')
  assert.equal(filled.ok, true)
  assert.doesNotMatch(filled.message, /codigo-secreto/)
})

test('próximo número tem teto de 999.999.999', () => {
  assert.equal(checkNfceNextNumber('999999999').ok, true)
  assert.equal(checkNfceNextNumber('1000000000').ok, false)
  assert.match(checkNfceNextNumber('1000000000').message, /999999999/)
})

test('IBGE confere contra a UF ao digitar', () => {
  assert.equal(checkIbge('2100055', 'MA').ok, true)
  const wrong = checkIbge('3550308', 'MA')
  assert.equal(wrong.ok, false)
  assert.match(wrong.message, /não é de MA/)
})

test('CSC ID zero é inválido e zeros à esquerda são removidos', () => {
  assert.equal(checkCscId('000000').ok, false)
  const normalized = checkCscId('000002')
  assert.equal(normalized.ok, true)
  assert.match(normalized.message, /CSC ID certo: 2/)
})

test('CPF/CNPJ do consumidor confere ao digitar (opcional)', () => {
  assert.equal(checkConsumerDocument('').ok, true)
  assert.equal(checkConsumerDocument('52998224725').ok, true)
  assert.equal(checkConsumerDocument('52998224726').ok, false)
  assert.equal(checkConsumerDocument('11222333000181').ok, true)
  assert.equal(checkConsumerDocument('11222333000182').ok, false)
  assert.match(checkConsumerDocument('123').message, /você digitou 3/)
})
