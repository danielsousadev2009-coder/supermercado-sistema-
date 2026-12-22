const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '../../..')
const migration = fs.readFileSync(
  path.join(root, 'supabase/migrations/202612210001_nfce_production_readiness.sql'),
  'utf8',
)
const verifier = fs.readFileSync(
  path.join(root, 'supabase/functions/nfce-authorized-result/index.ts'),
  'utf8',
)
const desktop = fs.readFileSync(path.resolve(__dirname, '../src/main.cjs'), 'utf8')
const web = fs.readFileSync(path.join(root, 'apps/web/src/App.tsx'), 'utf8')

test('NFC-e number reservation is store-scoped, locked, and prevents duplicate active sale documents', () => {
  assert.match(migration, /create unique index if not exists fiscal_documents_nfce_active_sale_unique/)
  assert.match(migration, /function public\.reserve_nfce_document\(p_sale_id uuid\)/)
  assert.match(migration, /for update;/)
  assert.match(migration, /nfce_production_next_number = nfce_production_next_number \+ 1/)
  assert.match(migration, /nfce_next_number = nfce_next_number \+ 1/)
})

test('production remains blocked until the bridge can verify the database reservation directly', () => {
  assert.match(migration, /function public\.set_nfce_production_enabled/)
  assert.match(migration, /Producao NFC-e bloqueada: o Local Bridge ainda nao valida diretamente a reserva fiscal no Supabase/)
  assert.match(migration, /role = 'owner'/)
  assert.match(migration, /authorization_attestation_hash ~ '\^\[0-9a-f\]\{64\}\$'/)
  assert.match(migration, /Todos os produtos ativos precisam de perfil fiscal revisado/)
  assert.match(desktop, /status: 'production_blocked'/)
})

test('authorized NFC-e persistence verifies model, environment, QR code, signature, and stored files', () => {
  assert.match(verifier, /value\(signedIde, 'mod'\) !== '65'/)
  assert.match(verifier, /value\(signedIde, 'tpAmb'\) !== environment/)
  assert.match(verifier, /verificarAssinatura\(payload\.signedXml\)/)
  assert.match(verifier, /infNFeSupl/)
  assert.match(verifier, /record_nfce_authorized_result/)
})

test('PDV reserves and starts the database document before local transmission and server verification', () => {
  const emissionStart = web.indexOf('async function emitNfceForLastSale')
  const emissionEnd = web.indexOf('\n  async function ', emissionStart + 1)
  const emission = web.slice(emissionStart, emissionEnd)
  const reserveIndex = emission.indexOf("'reserve_nfce_document'")
  const prepareIndex = emission.indexOf("bridgeFetch('/fiscal/nfce/prepare'")
  const beginIndex = emission.indexOf("'begin_nfce_transmission'")
  const sendIndex = emission.indexOf("bridgeFetch('/fiscal/nfce/send'")
  const finishIndex = emission.indexOf('await finishNfceResult(')

  assert.ok(reserveIndex >= 0 && reserveIndex < prepareIndex)
  assert.ok(prepareIndex < beginIndex && beginIndex < sendIndex && sendIndex < finishIndex)
  assert.match(web, /supabase\.functions\.invoke\(\s*'nfce-authorized-result'/)
  assert.match(web, /nfce_authorization_mode !== configuration\.nfce_environment/)
  assert.match(
    desktop,
    /\['\/fiscal\/nfce\/emit',\s*'\/fiscal\/nfce\/prepare',\s*'\/fiscal\/nfce\/send',\s*'\/fiscal\/nfce\/recover',\s*'\/fiscal\/nfce\/reconcile'\]\.includes\(url\.pathname\)\s*&&\s*!origin/,
  )
  assert.match(desktop, /A emissão em produção permanece bloqueada até o aplicativo validar diretamente a reserva fiscal no Supabase/)
})
