const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const main = fs.readFileSync(
  path.resolve(__dirname, '../src/main.cjs'),
  'utf8',
)

test('NFC-e CSC is prepared locally and not sent to Supabase', () => {
  assert.match(main, /localNfceCscPath/)
  assert.match(main, /credentials\[environment\]/)
  assert.match(main, /version: 2, credentials/)
  assert.match(main, /\/fiscal\/nfce\/csc\/status/)
  assert.match(main, /\/fiscal\/nfce\/csc\/configure/)
  assert.match(main, /safeStorage\.encryptString/)
  assert.doesNotMatch(main, /supabase\.(?:from|rpc|functions)\([^)]*(?:csc|CSC)/is)
})

test('NFC-e issuance queues through the local UniNFe adapter', () => {
  assert.match(main, /\/fiscal\/nfce\/emit/)
  assert.match(main, /uninfeAdapter\.submitXml/)
  assert.match(main, /buildUnsignedNfceXml/)
  assert.match(main, /nfce: true/)
  assert.doesNotMatch(main, /CSC preparado localmente, mas emissão NFC-e modelo 65 ainda não está habilitada/)
})
