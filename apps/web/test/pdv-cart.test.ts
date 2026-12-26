import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { addProductToCart, findScannedProduct, parseCartQuantity } from '../src/pdv-cart.ts'

const coca = { id: 'coca', name: 'Coca-Cola 2L', sale_price: 10, stock: 12, is_weighed: false }

test('clique no produto de unidade adiciona e confirma', () => {
  const first = addProductToCart([], coca)
  assert.equal(first.ok, true)
  if (!first.ok) return
  assert.equal(first.cart[0].quantity, 1)
  assert.match(first.message, /adicionado à venda/)
  const second = addProductToCart(first.cart, coca)
  assert.equal(second.ok && second.quantityInCart, 2)
})

test('sem estoque ou sem preço não adiciona e diz o motivo', () => {
  const noStock = addProductToCart([], { ...coca, stock: 0 })
  assert.equal(noStock.ok, false)
  if (!noStock.ok) assert.match(noStock.reason, /sem estoque/)
  const noPrice = addProductToCart([], { ...coca, sale_price: 0 })
  assert.equal(noPrice.ok, false)
  if (!noPrice.ok) assert.match(noPrice.reason, /sem preço/)
})

test('não passa do estoque', () => {
  const full = addProductToCart([], { ...coca, stock: 1 })
  assert.equal(full.ok, true)
  if (!full.ok) return
  const over = addProductToCart(full.cart, { ...coca, stock: 1 })
  assert.equal(over.ok, false)
  if (!over.ok) assert.match(over.reason, /Estoque insuficiente/)
})

test('pesável exige peso válido e soma em kg', () => {
  const banana = { id: 'banana', name: 'Banana', sale_price: 6.99, stock: 20, is_weighed: true }
  assert.equal(addProductToCart([], banana).ok, false)
  const added = addProductToCart([], banana, 0.85)
  assert.equal(added.ok && added.quantityInCart, 0.85)
})

test('bipar acha só o código exato', () => {
  const products = [{ barcode: '7894900011517' }, { barcode: null }]
  assert.equal(findScannedProduct(products, ' 7894900011517 '), products[0])
  assert.equal(findScannedProduct(products, '789490001151'), undefined)
  assert.equal(findScannedProduct(products, ''), undefined)
})

test('quantidade aceita vírgula', () => {
  assert.equal(parseCartQuantity('0,850', true), 0.85)
  assert.equal(parseCartQuantity('3', false), 3)
  assert.equal(parseCartQuantity('', false), null)
  assert.equal(parseCartQuantity('abc', false), null)
})

test('PDV não usa window.prompt e mostra retorno do clique', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const pdv = app.slice(app.indexOf('function PDV('), app.indexOf('function FiscalPage'))
  assert.equal(pdv.includes('window.prompt('), false)
  assert.match(pdv, /pdv-cart-feedback/)
  assert.match(pdv, /aria-label=\{`Adicionar \$\{product\.name\} à venda`\}/)
})
