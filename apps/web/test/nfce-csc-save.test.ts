import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeCscCode, normalizeCscId, saveNfceCscLocal, validateNfceCsc } from '../src/nfce-csc.ts'

test('validateNfceCsc: mensagens específicas por campo', () => {
  assert.match((validateNfceCsc('', 'abc12345') as { error: string }).error, /Falta o CSC ID/)
  assert.match((validateNfceCsc('1A', 'abc12345') as { error: string }).error, /só números/)
  assert.match((validateNfceCsc('1', '   ') as { error: string }).error, /Falta o código CSC/)
  assert.match((validateNfceCsc('1', 'abc') as { error: string }).error, /curto demais \(3 caracteres\)/)
})

test('validateNfceCsc: remove espaços e quebras da colagem sem alterar o código', () => {
  const result = validateNfceCsc(' 000001 ', ' AB12 CD34\nEF56 ')
  assert.deepEqual(result, { ok: true, cscId: '1', csc: 'AB12CD34EF56' })
  assert.equal(normalizeCscCode(' a b\tc\nd '), 'abcd')
})

test('saveNfceCscLocal: sucesso envia código normalizado e confirma com o ID', async () => {
  let sentBody = ''
  const result = await saveNfceCscLocal(async (path, init) => {
    assert.equal(path, '/fiscal/nfce/csc/configure')
    sentBody = String(init?.body)
    return { ok: true, status: 200, json: async () => ({ success: true, cscId: '1' }) }
  }, '000001', ' AB12 CD34 EF56 ', 'homologacao')
  assert.deepEqual(JSON.parse(sentBody), { cscId: '1', csc: 'AB12CD34EF56', environment: 'homologacao' })
  assert.deepEqual(result, { ok: true, cscId: '1', message: 'CSC de homologacao salvo com sucesso neste computador (ID 1).' })
})

test('saveNfceCscLocal: validação não chama o bridge', async () => {
  let called = false
  const result = await saveNfceCscLocal(async () => {
    called = true
    throw new Error('não deveria chamar')
  }, '', '')
  assert.equal(called, false)
  assert.equal(result.ok, false)
})

test('saveNfceCscLocal: erro do bridge vira mensagem clara', async () => {
  const result = await saveNfceCscLocal(async () => ({
    ok: false,
    status: 400,
    json: async () => ({ success: false, error: 'O armazenamento criptografado do sistema não está disponível neste computador.' }),
  }), '1', 'AB12CD34EF56')
  assert.deepEqual(result, {
    ok: false,
    message: 'O armazenamento criptografado do sistema não está disponível neste computador.',
  })
})

test('saveNfceCscLocal: resposta sem JSON e falha de conexão têm mensagem própria', async () => {
  const badJson = await saveNfceCscLocal(async () => ({
    ok: false,
    status: 502,
    json: async () => { throw new Error('invalid json') },
  }), '1', 'AB12CD34EF56')
  assert.match((badJson as { message: string }).message, /HTTP 502/)

  const offline = await saveNfceCscLocal(async () => {
    throw new Error('A conexão com o Local Bridge foi interrompida.')
  }, '1', 'AB12CD34EF56')
  assert.match((offline as { message: string }).message, /Local Bridge/)
})

test('normalizeCscId: sem zeros à esquerda, 1-6 dígitos, diferente de zero', () => {
  assert.equal(normalizeCscId('000002'), '2')
  assert.equal(normalizeCscId('000000'), null)
  assert.equal(normalizeCscId('1234567'), null)
  assert.match((validateNfceCsc('000000', 'abc12345') as { error: string }).error, /CSC ID inválido/)
})
