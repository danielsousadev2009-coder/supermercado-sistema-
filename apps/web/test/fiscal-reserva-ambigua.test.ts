import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('reserva fiscal qualifica series/number (regressao ambiguous)', () => {
  const sql = readFileSync(
    new URL('../../../supabase/migrations/202612260019_reserva_serie_ambigua.sql', import.meta.url),
    'utf8',
  )
  assert.ok((sql.match(/#variable_conflict use_column/g) || []).length >= 2)
  assert.match(sql, /d\.series = v_series/)
  assert.match(sql, /d\.number = v_next_number/)
  assert.match(sql, /d\.series = v_config\.nfe_series/)
  assert.doesNotMatch(sql, /^\s+and series =/m)
  assert.doesNotMatch(sql, /^\s+and number =/m)
})
