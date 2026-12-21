const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const migration = fs.readFileSync(
  path.resolve(__dirname, '../../../supabase/migrations/202612200008_role_discount_limits.sql'),
  'utf8',
)
const smoke = fs.readFileSync(
  path.resolve(__dirname, '../../../supabase/verification/test_role_discount_limits.sql'),
  'utf8',
)

test('database role discount limits are constrained per store and role', () => {
  assert.match(migration, /create table if not exists public\.store_discount_limits/)
  assert.match(migration, /primary key \(store_id, role\)/)
  assert.match(migration, /check \(role in \('owner', 'manager', 'operator'\)\)/)
  assert.match(migration, /check \(max_discount_percent between 0 and 100\)/)
  assert.match(migration, /sales_role_discount_limit/)
  assert.match(migration, /owner', 10::numeric/)
  assert.match(migration, /manager', 10::numeric/)
  assert.match(migration, /operator', 0::numeric/)
})

test('database sale trigger rejects operator discount above limit', () => {
  assert.match(migration, /create or replace function public\.check_sale_discount_limit/)
  assert.match(migration, /Desconto acima do limite permitido/)
  assert.match(migration, /new\.discount > round\(new\.subtotal \* v_limit \/ 100, 2\)/)
  assert.match(migration, /before insert or update of subtotal, discount, store_id/)
})

test('isolated smoke test checks rejected and accepted operator discounts', () => {
  assert.match(smoke, /DISCOUNT-LIMIT-TEST/)
  assert.match(smoke, /100, 1, 99/)
  assert.match(smoke, /100, 0, 100/)
  assert.match(smoke, /rollback/)
})
