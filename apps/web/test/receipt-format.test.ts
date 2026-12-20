import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatReceiptMoney,
  parseReceiptMoney,
  wrapReceiptLine,
} from '../src/receipt-format.ts'

test('parses Brazilian currency with thousands separators for receipt totals', () => {
  assert.equal(parseReceiptMoney('R$ 1.234,56'), 1234.56)
  assert.equal(parseReceiptMoney('1234.56'), 1234.56)
  assert.equal(parseReceiptMoney(''), null)
  assert.match(formatReceiptMoney('R$ 1.234,56'), /1\.234,56/)
})

test('wraps long receipt item names without dropping characters or exceeding width', () => {
  const itemName = 'PAPEL TOALHA FAMILIAR 2UN. EXTRA'
  const lines = wrapReceiptLine(itemName, 12)

  assert.ok(lines.every(line => line.length <= 12))
  assert.equal(lines.join('').replace(/\s/g, ''), itemName.replace(/\s/g, ''))
})
