// CSC por ambiente: homologação e produção têm CSCs diferentes; o formato
// antigo (único, sem ambiente) vira legado compartilhado com aviso.
const test = require('node:test')
const assert = require('node:assert/strict')
const {
  parseCscStore,
  getCscForEnvironment,
  setCscForEnvironment,
  clearCscForEnvironment,
  cscStoreIsEmpty,
} = require('../src/nfce-csc-store.cjs')

test('CSC salvo em produção não aparece em homologação (e vice-versa)', () => {
  let store = parseCscStore(null)
  store = setCscForEnvironment(store, 'producao', { cscId: '000002', csc: 'CSC-PRODUCAO-123' })
  assert.deepEqual(getCscForEnvironment(store, 'producao'), {
    cscId: '2', csc: 'CSC-PRODUCAO-123', environment: 'producao', sharedLegacy: false,
  })
  assert.equal(getCscForEnvironment(store, 'homologacao'), null)

  store = setCscForEnvironment(store, 'homologacao', { cscId: '1', csc: 'CSC-HOMOLOG-456' })
  assert.equal(getCscForEnvironment(store, 'homologacao').csc, 'CSC-HOMOLOG-456')
  assert.equal(getCscForEnvironment(store, 'producao').csc, 'CSC-PRODUCAO-123')
})

test('legado v1 vale para os dois ambientes com sharedLegacy até salvar cada um', () => {
  let store = parseCscStore({ version: 1, cscId: '000003', csc: 'CSC-LEGADO-789' })
  assert.equal(getCscForEnvironment(store, 'producao').sharedLegacy, true)
  assert.equal(getCscForEnvironment(store, 'producao').cscId, '3')
  assert.equal(getCscForEnvironment(store, 'homologacao').sharedLegacy, true)

  // Salvar produção: legado passa a valer só para homologação.
  store = setCscForEnvironment(store, 'producao', { cscId: '2', csc: 'CSC-PRODUCAO-123' })
  assert.equal(getCscForEnvironment(store, 'producao').sharedLegacy, false)
  assert.equal(getCscForEnvironment(store, 'homologacao').sharedLegacy, true)
  assert.equal(getCscForEnvironment(store, 'homologacao').csc, 'CSC-LEGADO-789')

  // Salvar homologação: legado some.
  store = setCscForEnvironment(store, 'homologacao', { cscId: '1', csc: 'CSC-HOMOLOG-456' })
  assert.equal(store.legacy, null)
  assert.equal(getCscForEnvironment(store, 'homologacao').sharedLegacy, false)
})

test('limpar um ambiente não apaga o CSC do outro', () => {
  let store = parseCscStore(null)
  store = setCscForEnvironment(store, 'producao', { cscId: '2', csc: 'CSC-PRODUCAO-123' })
  store = setCscForEnvironment(store, 'homologacao', { cscId: '1', csc: 'CSC-HOMOLOG-456' })
  store = clearCscForEnvironment(store, 'homologacao')
  assert.equal(getCscForEnvironment(store, 'homologacao'), null)
  assert.equal(getCscForEnvironment(store, 'producao').csc, 'CSC-PRODUCAO-123')
  store = clearCscForEnvironment(store, 'producao')
  assert.equal(cscStoreIsEmpty(store), true)
})

test('CSC ID inválido é recusado com mensagem clara', () => {
  const store = parseCscStore(null)
  assert.throws(
    () => setCscForEnvironment(store, 'producao', { cscId: '000000', csc: 'CSC-VALIDO-123' }),
    /CSC ID válido/,
  )
  assert.throws(
    () => setCscForEnvironment(store, 'producao', { cscId: '1234567', csc: 'CSC-VALIDO-123' }),
    /CSC ID válido/,
  )
  assert.throws(
    () => setCscForEnvironment(store, 'teste', { cscId: '1', csc: 'CSC-VALIDO-123' }),
    /ambiente do CSC/,
  )
})
