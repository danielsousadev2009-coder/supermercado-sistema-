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
  assert.match(main, /\/fiscal\/nfce\/csc\/status/)
  assert.match(main, /\/fiscal\/nfce\/csc\/configure/)
  assert.match(main, /safeStorage\.encryptString/)
  assert.doesNotMatch(main, /supabase.*csc|csc.*supabase/is)
})

test('NFC-e emission remains disabled while CSC preparation is available', () => {
  assert.match(main, /CSC preparado localmente, mas emissão NFC-e modelo 65 ainda não está habilitada/)
  assert.match(main, /nfce: false/)
})
