// Migration da auditoria NFC-e (202612260014): teto nas RPCs, bloquear sem
// alterar contador, liberação guardada e trigger anti-not_transmitted.
// A migration é só arquivo neste commit; aplicar no Supabase é etapa manual.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const migration = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'supabase/migrations/202612260014_auditoria_nfce.sql'),
  'utf8',
)

test('teto 999.999.999 em set_nfce, reserve e constraints', () => {
  assert.match(migration, /p_next_number > 999999999/)
  assert.match(migration, /v_next_number > 999999999/)
  assert.match(migration, /nfce_next_number_homologacao between 1 and 999999999/)
  assert.match(migration, /nfce_next_number_producao between 1 and 999999999/)
  assert.match(migration, /number between 1 and 999999999/)
})

test('bloquear não altera série/número/natureza de nenhum ambiente', () => {
  assert.match(migration, /nfce_series = case when p_enabled/)
  assert.match(migration, /nfce_next_number_homologacao = case when p_enabled and p_environment = 'homologacao'/)
  assert.match(migration, /nfce_next_number_producao = case when p_enabled and p_environment = 'producao'/)
  assert.match(migration, /nfce_nature_operation = case when p_enabled/)
})

test('liberação de pendente exige ausência de chave/XML/QR/protocolo e dono', () => {
  assert.match(migration, /create or replace function public\.release_untransmitted_nfce_document/)
  assert.match(migration, /v_document\.access_key is not null/)
  assert.match(migration, /v_document\.xml_signed is not null/)
  assert.match(migration, /role = 'owner'/)
  assert.match(migration, /nfce_pending_released_untransmitted/)
  assert.match(migration, /for update/)
})

test('trigger proíbe not_transmitted com XML ou chave vinculados', () => {
  assert.match(migration, /guard_not_transmitted_without_signed_xml/)
  assert.match(migration, /before update of status on public\.fiscal_documents/)
  assert.match(migration, /nao pode virar not_transmitted/)
})
