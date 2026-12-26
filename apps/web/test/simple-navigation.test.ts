import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const app = fs.readFileSync(
  path.resolve(import.meta.dirname, '../src/App.tsx'),
  'utf8',
)

test('operator navigation is limited to essential operational pages', () => {
  assert.match(app, /role === 'operator'/)
  assert.match(app, /\['Vendas', 'Produtos', 'Estoque', 'Equipamentos'\]/)
})

test('Vendas is the first navigation item', () => {
  assert.match(app, /const navItems[\s\S]*?\{ label: 'Vendas', icon: CreditCard \}/)
})

test('Perfil Tributário e Configurações têm entrada visível no menu', () => {
  assert.match(app, /\{ label: 'Perfil Tributário', icon: Receipt \}/)
  assert.match(app, /\{ label: 'Configurações', icon: Settings \}/)
  // Operador continua sem acesso: a lista dele não inclui as duas telas.
  assert.doesNotMatch(app, /OPERATOR_PAGES: Page\[\] = \[[^\]]*Perfil Tributário/)
})

test('pendência tributária no PDV e no produto leva direto à confirmação', () => {
  assert.match(app, /Confirmar perfil tributário/)
  assert.match(app, /lastSaleTaxPending/)
  assert.match(app, /onOpenTaxReview=\{\(\) => setPage\('Perfil Tributário'\)\}/)
})
