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
  const profileCheck = app.indexOf('perfil tributário não confirmado', emitStart)
  assert.ok(profileCheck > emitStart && profileCheck < reserve)
  assert.match(app, /getNfeSalesProfileMissingFields\(\s*salesProfileFor\(item\.products\), form\.nfeCrt,/)
})

test('A15/A16 web: sessao ao bridge, unicidade entre modelos e timeout fiscal', () => {
  assert.match(app, /getBridgeSupabaseSession/)
  assert.match(app, /supabase: await getBridgeSupabaseSession\(\)/)
  assert.match(app, /unicidade fiscal por venda entre modelos e ambientes/)
  assert.match(app, /120000/)
  assert.match(app, /timeoutMs/)
})

test('denegacao e status proprio e documento mostra reconciliacao', () => {
  assert.match(app, /result\.status === 'denied'\s*\?\s*'denied'/)
  assert.doesNotMatch(app, /'denied' \? 'rejected'/)
  assert.match(app, /não reconciliado/)
  assert.match(app, /Pendente sem chave: não retransmita/)
  assert.match(app, /Atualizar documentos/)
  assert.match(app, /\.limit\(50\)/)
})
