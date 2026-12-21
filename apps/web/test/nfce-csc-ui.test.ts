import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const app = fs.readFileSync(
  path.resolve(process.cwd(), 'apps/web/src/App.tsx'),
  'utf8',
)

test('NFC-e setup explains how CSC, A1, and homologation status work', () => {
  assert.match(app, /Configuração da NFC-e/)
  assert.match(app, /Salvar CSC neste computador/)
  assert.match(app, /Testar conexão da NFC-e/)
  assert.match(app, /O CSC não é enviado ao Supabase/)
  assert.match(app, /Produção/)
  assert.match(app, /Liberar produção/)
  assert.match(app, /CSC de produção/)
  assert.match(app, /Homologação/)
  assert.doesNotMatch(app, /Preparar NF-e 55 em homologação/)
})

test('print action is labeled as a commercial receipt', () => {
  assert.match(app, /Imprimir comprovante/)
})
