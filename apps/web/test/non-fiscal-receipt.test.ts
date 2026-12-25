import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const app = fs.readFileSync(
  path.resolve(import.meta.dirname, '../src/App.tsx'),
  'utf8',
)

test('commercial thermal receipt is clearly identified as non-fiscal', () => {
  assert.match(app, /COMPROVANTE NÃO FISCAL/)
  assert.match(app, /SEM VALOR FISCAL/)
  assert.match(app, /NÃO É DANFE, NFC-e, SAT OU CUPOM FISCAL/)
})

test('non-fiscal receipt does not claim fiscal authorization', () => {
  assert.doesNotMatch(app, /chave de acesso autorizada[\s\S]*?protocolo autorizado/)
})
