import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const indexHtml = fs.readFileSync(
  path.resolve(import.meta.dirname, '../index.html'),
  'utf8',
)
const vercel = JSON.parse(fs.readFileSync(
  path.resolve(import.meta.dirname, '../../../vercel.json'),
  'utf8',
))

test('CSP presente no index.html e nos headers da Vercel', () => {
  assert.match(indexHtml, /http-equiv="Content-Security-Policy"/)
  for (const directive of [
    "default-src 'self'",
    "script-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    'https://*.supabase.co',
    'http://127.0.0.1:8847',
  ]) {
    assert.ok(indexHtml.includes(directive), `CSP sem ${directive}`)
  }
  assert.doesNotMatch(indexHtml, /script-src[^;]*unsafe-inline/)
  assert.doesNotMatch(indexHtml, /script-src[^;]*unsafe-eval/)

  const headers = vercel.headers?.[0]?.headers || []
  const csp = headers.find((header: { key: string }) => header.key === 'Content-Security-Policy')
  assert.ok(csp, 'vercel.json sem header CSP')
  assert.match(csp.value, /frame-ancestors 'none'/)
})
