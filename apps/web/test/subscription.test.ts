import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  daysUntilDue, effectiveSubscriptionStatus, nextDueDate, subscriptionStatusLabel,
} from '../src/subscription.ts'

const app = fs.readFileSync(path.resolve(import.meta.dirname, '../src/App.tsx'), 'utf8')
const migration = fs.readFileSync(
  path.resolve(import.meta.dirname, '../../../supabase/migrations/202612260025_saas_admin.sql'),
  'utf8',
)

test('status efetivo: vencida so quando passa do vencimento', () => {
  assert.equal(effectiveSubscriptionStatus('active', '2027-01-10', '2027-01-10'), 'active')
  assert.equal(effectiveSubscriptionStatus('active', '2027-01-09', '2027-01-10'), 'overdue')
  assert.equal(effectiveSubscriptionStatus('blocked', '2027-02-01', '2027-01-10'), 'blocked')
  assert.equal(effectiveSubscriptionStatus('cancelled', null, '2027-01-10'), 'cancelled')
  assert.equal(subscriptionStatusLabel('overdue'), 'Vencida')
})

test('marcar pago renova um mes sem perder dias pagos', () => {
  assert.equal(nextDueDate('2027-01-20', '2027-01-10'), '2027-02-20')
  assert.equal(nextDueDate('2026-12-20', '2027-01-10'), '2027-02-10')
  assert.equal(nextDueDate('2027-01-31', '2027-01-10'), '2027-02-28')
  assert.equal(nextDueDate(null, '2026-12-26'), '2027-01-26')
  assert.equal(daysUntilDue('2027-01-09', '2027-01-10'), -1)
})

test('painel admin so aparece para platform_admin', () => {
  assert.match(app, /'Administração'/)
  assert.match(app, /isPlatformAdmin/)
  assert.match(app, /admin_list_stores/)
  assert.match(app, /admin_mark_paid/)
  assert.match(app, /admin_set_store_blocked/)
})

test('migration protege admin e nao apaga dados ao bloquear', () => {
  assert.match(migration, /create table if not exists public\.platform_admins/)
  assert.match(migration, /create table if not exists public\.store_subscriptions/)
  assert.match(migration, /raise exception 'Apenas o administrador da plataforma/)
  assert.doesNotMatch(migration, /delete from public\.(sales|stores|fiscal_documents)/)
  // Bloqueio trava venda nova, nao documento ja autorizado.
  assert.match(migration, /before insert on public\.sales/)
  assert.doesNotMatch(migration, /before (insert|update|delete) on public\.fiscal_documents/)
})
