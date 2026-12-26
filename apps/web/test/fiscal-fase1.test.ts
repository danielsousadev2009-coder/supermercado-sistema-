import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const app = fs.readFileSync(
  path.resolve(import.meta.dirname, '../src/App.tsx'),
  'utf8',
)

test('C10 web: producao exige perfil confirmado antes de reservar', () => {
  const emitStart = app.indexOf('async function emitNfceForSelectedSale')
  const reserve = app.indexOf('reserve_nfce_document', emitStart)
  const profileCheck = app.indexOf('pré-validação', emitStart)
  assert.ok(profileCheck > emitStart && profileCheck < reserve)
  assert.match(app, /requireConfirmation: nfceEnvironment === 'producao'/)
  assert.match(app, /validateSaleForNfce/)
})

test('A15/A16 web: sessao ao bridge, unicidade por ambiente e timeout fiscal', () => {
  assert.match(app, /getBridgeSupabaseSession/)
  assert.match(app, /const bridgeSession = await getBridgeSupabaseSession\(\)/)
  assert.match(app, /Unicidade fiscal por venda e ambiente/)
  assert.match(app, /120000/)
  assert.match(app, /timeoutMs/)
})

test('denegacao e status proprio e documento mostra reconciliacao', () => {
  assert.match(app, /classifyNfceRecordStatus\(result\)/)
  assert.doesNotMatch(app, /'denied' \? 'rejected'/)
  assert.match(app, /Não reconciliado/)
  assert.match(app, /Pendente sem chave: não retransmita/)
  assert.match(app, /Atualizar documentos/)
  assert.match(app, /\.limit\(50\)/)
})
