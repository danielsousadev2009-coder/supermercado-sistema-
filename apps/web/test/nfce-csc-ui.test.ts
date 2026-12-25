import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const app = fs.readFileSync(
  path.resolve(import.meta.dirname, '../src/App.tsx'),
  'utf8',
)

test('NFC-e emission UI keeps CSC local and gates production', () => {
  assert.match(app, /NFC-e modelo 65 — emissão e conexão SEFAZ/)
  assert.match(app, /não é enviado ao Supabase/)
  assert.match(app, /Confirmo a emissão em PRODUÇÃO/)
  assert.match(app, /\/fiscal\/nfce\/status/)
  assert.match(app, /\/fiscal\/nfce\/authorize/)
  assert.match(app, /reserve_nfce_document/)
  assert.match(app, /set_nfce_emission_enabled/)
})

test('print action is labeled as a commercial receipt', () => {
  assert.match(app, /Imprimir comprovante/)
})
