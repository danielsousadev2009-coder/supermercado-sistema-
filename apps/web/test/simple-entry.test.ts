import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const app = fs.readFileSync(
  path.resolve(process.cwd(), 'apps/web/src/App.tsx'),
  'utf8',
)

test('completed setup opens directly in PDV', () => {
  assert.match(
    app,
    /localStorage\.getItem\('zenira-installation-guide-dismissed'\) === 'true' \? 'Vendas' : 'Implantação/,
  )
})

test('closing or failing setup fallback opens PDV', () => {
  assert.match(
    app,
    /catch \{[\s\S]*?setPage\('Vendas'\)[\s\S]*?return[\s\S]*?\}[\s\S]*?setPage\('Vendas'\)/,
  )
})
