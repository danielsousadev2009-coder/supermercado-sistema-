const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const main = [
  '../src/main.cjs',
  '../src/bridge-server.cjs',
].map(file => fs.readFileSync(path.resolve(__dirname, file), 'utf8')).join('\n')

test('NFC-e CSC is prepared locally and not sent to Supabase', () => {
  assert.match(main, /localNfceCscPath/)
  assert.match(main, /\/fiscal\/nfce\/csc\/status/)
  assert.match(main, /\/fiscal\/nfce\/csc\/configure/)
  assert.match(main, /safeStorage\.encryptString/)
  assert.doesNotMatch(main, /supabase.*csc|csc.*supabase/is)
})

test('NFC-e emission endpoints are implemented with local CSC', () => {
  assert.match(main, /\/fiscal\/nfce\/status/)
  assert.match(main, /\/fiscal\/nfce\/authorize/)
  assert.match(main, /\/fiscal\/nfce\/consult/)
  assert.match(main, /nfce: true/)
  assert.match(main, /nfce_emission: true/)
  assert.doesNotMatch(main, /emissão NFC-e modelo 65 ainda não está habilitada/)
})
