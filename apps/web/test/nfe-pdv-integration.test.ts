import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const appPath = path.resolve(import.meta.dirname, '../src/App.tsx')
const app = fs.readFileSync(appPath, 'utf8')

test('interface não mostra NF-e modelo 55: sem aba, sem seção e sem botão no PDV', () => {
  assert.doesNotMatch(app, /nfe55/)
  assert.doesNotMatch(app, /NF-e 55/)
  assert.doesNotMatch(app, /modelo 55/)
  assert.doesNotMatch(app, /Preparar NF-e/)
})

test('fiscal emission blocks duplicate sale documents before reservation', () => {
  assert.match(app, /Esta venda já possui documento fiscal pendente ou autorizado/)
  assert.match(app, /\.eq\('sale_id', sale\.id\)/)
  assert.match(app, /\.in\('status', \['pending', 'transmitting', 'authorized', 'contingency'\]\)/)
  assert.match(app, /reserve_nfce_document/)
})

test('PDV não coleta destinatário de NF-e: só NFC-e, consumidor opcional', () => {
  assert.doesNotMatch(app, /nfeRecipientDocument/)
  assert.match(app, /CPF\/CNPJ do consumidor \(opcional\)/)
})
