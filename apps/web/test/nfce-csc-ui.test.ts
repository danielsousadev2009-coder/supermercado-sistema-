import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const app = fs.readFileSync(
  path.resolve(process.cwd(), 'apps/web/src/App.tsx'),
  'utf8',
)

test('NFC-e CSC is presented as local preparation', () => {
  assert.match(app, /NFC-e modelo 65 — preparação do CSC/)
  assert.match(app, /não habilita emissão NFC-e/)
  assert.match(app, /não é enviado ao Supabase/)
})

test('print action is labeled as a commercial receipt', () => {
  assert.match(app, /Imprimir comprovante/)
})
