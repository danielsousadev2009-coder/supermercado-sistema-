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
  assert.match(app, /\['Vendas', 'Controle de Caixa', 'Produtos', 'Estoque', 'Equipamentos'\]/)
})

test('Vendas is the first navigation item', () => {
  assert.match(app, /const navItems[\s\S]*?\{ label: 'Vendas', icon: CreditCard \}/)
})
