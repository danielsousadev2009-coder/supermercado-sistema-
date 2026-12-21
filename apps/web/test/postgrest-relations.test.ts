import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const app = fs.readFileSync(
  path.resolve(process.cwd(), 'apps/web/src/App.tsx'),
  'utf8',
)

test('product category embeds specify the direct foreign key', () => {
  assert.ok(app.includes('categories!products_category_id_fkey(name)'))
})

test('product brand embeds specify the direct foreign key', () => {
  assert.ok(app.includes('brands!products_brand_id_fkey(name)'))
})

test('ambiguous unqualified product category embeds are removed', () => {
  assert.doesNotMatch(app, /from\('products'\)[\s\S]{0,120}?select\('[^']*categories\(name\)/)
})
