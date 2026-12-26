const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const repoRoot = path.join(__dirname, '..', '..', '..')
const emission = fs.readFileSync(
  path.join(repoRoot, 'supabase/migrations/202612240009_nfce_emission.sql'),
  'utf8',
)
const fase1 = fs.readFileSync(
  path.join(repoRoot, 'supabase/migrations/202612250010_fase1_integridade_fiscal.sql'),
  'utf8',
)

test('C12: create_pending_nfce nao consome numeracao sem guardas', () => {
  assert.doesNotMatch(emission, /create or replace function public\.create_pending_nfce/)
  assert.match(emission, /drop function if exists public\.create_pending_nfce\(uuid\)/)
  assert.match(fase1, /drop function if exists public\.create_pending_nfce\(uuid\)/)
})

test('C10/A14/A16: reserva NFC-e com perfil confirmado, contador por ambiente e unicidade', () => {
  assert.match(fase1, /nfce_next_number_homologacao/)
  assert.match(fase1, /nfce_next_number_producao/)
  assert.match(fase1, /tax_confirmed_by is null/)
  assert.match(fase1, /cest_applicable is null/)
  assert.match(fase1, /fiscal_documents_one_active_per_sale/)
  assert.match(fase1, /status in \('pending', 'transmitting', 'authorized', 'contingency'\)/)
  // Reciclagem somente de rejeitado/nao transmitido; denegado fora.
  assert.match(fase1, /d\.status in \('rejected', 'not_transmitted'\)/)
  assert.match(fase1, /not in \('110', '301', '302', '303'\)/)
  assert.match(fase1, /sale_snapshot/)
  assert.match(fase1, /serie NFC-e de % ja foi utilizada/)
})

test('A15: XML assinado vinculado antes da transmissao e reserva validavel', () => {
  assert.match(fase1, /create or replace function public\.attach_nfce_signed_xml/)
  assert.match(fase1, /create or replace function public\.get_fiscal_reservation/)
  assert.match(fase1, /tax_confirmed/)
})

test('C9/A18: reconciliacao explicita e fim do legado Vault/bucket', () => {
  assert.match(fase1, /reconciliation_status/)
  assert.match(emission, /reconciliation_status = 'not_reconciled'/)
  assert.match(fase1, /drop function if exists public\.save_fiscal_configuration/)
  assert.match(fase1, /drop function if exists public\.save_nfce_configuration/)
  assert.match(fase1, /save_fiscal_configuration_vault_legacy/)
  assert.match(fase1, /drop column if exists csc,/)
  assert.match(fase1, /drop column if exists certificate_password_secret_id/)
  assert.match(fase1, /fiscal-certificates/)
  assert.doesNotMatch(fase1, /vault\.create_secret/)
})

test('denegacao e status proprio, nao rejeicao reciclavel', () => {
  assert.match(emission, /'denied'/)
  assert.match(emission, /p_sefaz_status not in \('110', '301', '302', '303'\)/)
})
