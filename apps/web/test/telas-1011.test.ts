import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { productSaveErrorMessage, productUpdatePayload } from '../src/first-use.ts'
import { diagnosticStructureStatus } from '../src/diagnostic-checks.ts'

const app = fs.readFileSync(path.resolve(import.meta.dirname, '../src/App.tsx'), 'utf8')
const css = fs.readFileSync(path.resolve(import.meta.dirname, '../src/App.css'), 'utf8')
const migration = fs.readFileSync(
  path.resolve(import.meta.dirname, '../../../supabase/migrations/202612260015_diagnostico_operacoes.sql'),
  'utf8',
)

test('editar produto nao manda store_id no UPDATE (grant e por coluna)', () => {
  const payload = productUpdatePayload({ store_id: 'loja', name: 'fenaflan ice', sale_price: 8 })
  assert.deepEqual(payload, { name: 'fenaflan ice', sale_price: 8 })
  assert.match(app, /update\(productUpdatePayload\(payload\)\)\.eq\('id', existingProductId\)\.eq\('store_id', storeId\)/)
  assert.doesNotMatch(app, /from\('suppliers'\)\.update\(\{[^}]*updated_at/)
  assert.match(productSaveErrorMessage('permission denied for table products'), /proprietário ou gerente/)
})

test('diagnostico nao le a tabela de idempotencia direto', () => {
  assert.doesNotMatch(app, /from\('sale_idempotency_requests'\)/)
  assert.match(app, /rpc\('diagnostic_operations_schema'\)/)
  assert.match(migration, /security definer/)
  assert.match(migration, /sale_idempotency_protected/)
  assert.doesNotMatch(migration, /grant (select|insert|update|delete).*sale_idempotency_requests/i)
})

test('item informativo nao reprova as estruturas', () => {
  assert.equal(diagnosticStructureStatus([{ status: 'info' }, { status: 'passed' }]), 'passed')
  assert.equal(diagnosticStructureStatus([{ status: 'info' }, { status: 'failed' }]), 'failed')
  assert.equal(diagnosticStructureStatus([{ status: 'info' }, { status: 'blocked' }]), 'blocked')
  assert.match(app, /info: 'INFORMATIVO'/)
  assert.match(app, /Item informativo: não é falha/)
})

test('checkboxes da tela Compras ficam pequenos e alinhados', () => {
  assert.match(app, /className="check-label wide">\s*<input type="checkbox" checked=\{productionConfirmed\}/)
  assert.match(app, /className="check-label wide">\s*<input type="checkbox" checked=\{autoSync\}/)
  assert.match(css, /\.form-grid label\.check-label[^{]*\{flex-direction:row/)
  assert.match(css, /input\[type="checkbox"\]\{width:16px;height:16px/)
})
