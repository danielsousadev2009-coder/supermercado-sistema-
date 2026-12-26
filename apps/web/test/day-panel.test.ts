import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  localDayRange, localToday, lowStockProducts, payablesDueSoon, summarizeDaySales,
} from '../src/day-panel.ts'

const app = fs.readFileSync(
  path.resolve(import.meta.dirname, '../src/App.tsx'),
  'utf8',
)

test('vendas de hoje somam total, quantidade e formas de pagamento', () => {
  const summary = summarizeDaySales([
    { total: '10.50', sale_payments: [{ method: 'cash', amount: '10.50' }] },
    {
      total: 20,
      sale_payments: [
        { method: 'pix', amount: 12 },
        { method: 'cash', amount: 8 },
      ],
    },
    { total: 5, sale_payments: [{ method: 'store_credit', amount: 5 }] },
  ])
  assert.equal(summary.total, 35.5)
  assert.equal(summary.count, 3)
  assert.deepEqual(summary.byMethod, [
    { method: 'cash', label: 'Dinheiro', total: 18.5 },
    { method: 'pix', label: 'Pix', total: 12 },
    { method: 'store_credit', label: 'Fiado', total: 5 },
  ])
  assert.deepEqual(summarizeDaySales([]), { total: 0, count: 0, byMethod: [] })
})

test('dia local comeca a meia-noite e termina na meia-noite seguinte', () => {
  const now = new Date(2026, 11, 25, 18, 30)
  const { startIso, endIso } = localDayRange(now)
  assert.equal(new Date(startIso).getTime(), new Date(2026, 11, 25).getTime())
  assert.equal(new Date(endIso).getTime(), new Date(2026, 11, 26).getTime())
  assert.equal(localToday(now), '2026-12-25')
})

test('produtos acabando: zerado e no minimo entram, acima do minimo nao', () => {
  const products = [
    { id: '1', name: 'Arroz', stock: 10, minimum_stock: 2 },
    { id: '2', name: 'Feijao', stock: 2, minimum_stock: 2 },
    { id: '3', name: 'Cafe', stock: 0, minimum_stock: 1 },
    { id: '4', name: 'Acucar', stock: '1', minimum_stock: '3' },
  ]
  assert.deepEqual(lowStockProducts(products).map(p => p.id), ['3', '4', '2'])
})

test('contas a pagar: vencidas e ate 7 dias entram, pagas e distantes nao', () => {
  const payables = [
    { id: 'a', due_date: '2026-12-20', amount: 100, paid_amount: 40, status: 'pending' },
    { id: 'b', due_date: '2026-12-25', amount: 50, paid_amount: 0, status: 'pending' },
    { id: 'c', due_date: '2027-01-01', amount: 70, paid_amount: 0, status: 'pending' },
    { id: 'd', due_date: '2027-01-02', amount: 70, paid_amount: 0, status: 'pending' },
    { id: 'e', due_date: '2026-12-26', amount: 70, paid_amount: 70, status: 'paid' },
  ]
  const due = payablesDueSoon(payables, '2026-12-25', 7)
  assert.deepEqual(due.map(p => p.id), ['a', 'b', 'c'])
  assert.equal(due[0].balance, 60)
  assert.equal(due[0].overdue, true)
  assert.equal(due[1].overdue, false)
})

test('tela inicial mostra o painel do dia com saidas para Produtos e Financeiro', () => {
  assert.match(app, /Painel do dia/)
  assert.match(app, /Vendas de hoje/)
  assert.match(app, /Produtos acabando/)
  assert.match(app, /Contas a pagar/)
  assert.match(app, /onOpenProducts=\{\(\) => setPage\('Produtos'\)\}/)
  assert.match(app, /onOpenFinance=\{\(\) => setPage\('Financeiro'\)\}/)
})
