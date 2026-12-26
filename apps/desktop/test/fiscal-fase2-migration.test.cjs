const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const repoRoot = path.join(__dirname, '..', '..', '..')
const fase2 = fs.readFileSync(
  path.join(repoRoot, 'supabase/migrations/202612260011_fase2_entrada_dfe.sql'),
  'utf8',
)

test('Fase 2: notas de entrada únicas por chave, itens e vínculos', () => {
  assert.match(fase2, /create table if not exists public\.incoming_nfe_notes/)
  assert.match(fase2, /unique \(store_id, environment, access_key\)/)
  assert.match(fase2, /status in \('pendente', 'conferida', 'entrada_feita', 'ignorada'\)/)
  assert.match(fase2, /create table if not exists public\.incoming_nfe_items/)
  assert.match(fase2, /unique \(note_id, item_number\)/)
  assert.match(fase2, /create table if not exists public\.supplier_product_links/)
  assert.match(fase2, /unique \(store_id, supplier_id, supplier_code\)/)
  assert.match(fase2, /enable row level security/)
})

test('Fase 2: distribuição aceita produção e grava cursor com cStat', () => {
  assert.match(fase2, /p_environment not in \('homologacao', 'producao'\)/)
  assert.doesNotMatch(fase2, /restrita a homologacao/)
  assert.match(fase2, /last_cstat/)
  assert.match(fase2, /next_allowed_at/)
  assert.match(fase2, /interval '1 hour'/)
})

test('Fase 2: entrada idempotente, perfil não confirmado, venda intacta', () => {
  assert.match(fase2, /create or replace function public\.confirm_incoming_nfe_entry/)
  assert.match(fase2, /if v_note\.status = 'entrada_feita' and v_note\.purchase_id is not null then\s+return v_note\.purchase_id;/)
  assert.match(fase2, /tax_confirmed_by, tax_confirmed_at/)
  assert.match(fase2, /null, null\s+\)\s+on conflict \(product_id\) do nothing;/)
  // Preço de venda nunca é atualizado pela entrada.
  assert.doesNotMatch(fase2, /set[^;]*sale_price\s*=/s)
  assert.match(fase2, /manifestation_status/)
  assert.match(fase2, /record_incoming_nfe_manifestation/)
})
