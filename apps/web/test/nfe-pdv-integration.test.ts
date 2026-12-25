import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const appPath = path.resolve(import.meta.dirname, '../src/App.tsx')
const app = fs.readFileSync(appPath, 'utf8')

test('PDV passes concluded sale and identified recipient to fiscal homologation', () => {
  assert.match(app, /onOpenNfeForSale/)
  assert.match(app, /Preparar NF-e 55 em homologação/)
  assert.match(app, /CPF\/CNPJ destinatário obrigatório/)
  assert.match(app, /initialSaleId/)
  assert.match(app, /initialRecipient/)
})

test('fiscal emission blocks duplicate sale documents before reservation', () => {
  assert.match(app, /Esta venda já possui documento fiscal pendente ou autorizado/)
  assert.match(app, /\.eq\('sale_id', sale\.id\)/)
  assert.match(app, /\.in\('status', \['pending', 'transmitting', 'authorized', 'contingency'\]\)/)
  assert.match(app, /reserve_nfe_homologation_document/)
})

test('buyer collection preserves CPF/CNPJ and address requirements', () => {
  assert.match(app, /nfeRecipientDocument/)
  assert.match(app, /nfeRecipientStreet/)
  assert.match(app, /nfeRecipientPostalCode/)
  assert.match(app, /Complete CPF\/CNPJ válido e endereço completo do destinatário/)
})
