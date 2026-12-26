import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateChange,
  calculateInstallmentsTotal,
  calculatePdvTotals,
  roundMoney,
} from '../src/pdv-calculations.ts'

test('rounds monetary values to cents', () => {
  assert.equal(roundMoney(10.005), 10.01)
  assert.equal(roundMoney(0.1 + 0.2), 0.3)
  assert.equal(roundMoney(Number.NaN), 0)
})

test('calculates repeated-item subtotal, discount and capped total', () => {
  const result = calculatePdvTotals([
    { sale_price: 12.35, quantity: 2 },
    { sale_price: 0.1, quantity: 3 },
  ], 5)

  assert.equal(result.subtotal, 25)
  assert.equal(result.total, 20)

  assert.deepEqual(calculatePdvTotals([{ sale_price: 1, quantity: 1 }], 5), {
    subtotal: 1,
    total: 0,
  })
})

test('calculates cash change with cents and never negative', () => {
  assert.equal(calculateChange('50,005', 49.995), 0.01)
  assert.equal(calculateChange('50,00', 49.99), 0.01)
  assert.equal(calculateChange(20, 12.345), 7.65)
  assert.equal(calculateChange(10, 12), 0)
  assert.equal(calculateChange('invalid', 12), 0)
})

test('calculates installments and rejects invalid values as zero', () => {
  assert.equal(calculateInstallmentsTotal([
    { amount: '10.10' },
    { amount: 20.2 },
  ]), 30.3)
  assert.equal(calculateInstallmentsTotal([
    { amount: 'invalid' },
  ]), 0)
})
