import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  applyCatalogToFiscalForm,
  applyCatalogToProductForm,
  catalogBarcodeProblem,
  catalogFoundMessage,
  parseCatalogLookup,
} from '../src/product-catalog.ts'
import { emptyProductFiscalForm } from '../src/product-fiscal.ts'
import { isValidGtin } from '../src/product-csv.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const app = fs.readFileSync(path.join(root, 'apps', 'web', 'src', 'App.tsx'), 'utf8')
const migration = fs.readFileSync(
  path.join(root, 'supabase', 'migrations', '202612260018_catalogo_produtos_e_csv.sql'),
  'utf8',
)

test('seed do catálogo: todo EAN tem dígito verificador válido', () => {
  const seed = migration.slice(
    migration.indexOf('insert into public.product_catalog'),
    migration.indexOf('on conflict (ean) do update'),
  )
  const eans = [...seed.matchAll(/\('(\d{13})',/g)].map(match => match[1])
  assert.ok(eans.length >= 30, `seed com ${eans.length} itens`)
  assert.equal(new Set(eans).size, eans.length)
  for (const ean of eans) assert.equal(isValidGtin(ean), true, ean)
  // Maranhão presente: Guaraná Jesus e River.
  assert.match(seed, /Guaraná Jesus PET 2L/)
  assert.match(seed, /Mini River Guaraná/)
  assert.match(seed, /Macarrão de Sêmola Espaguete Nº 8 Galo/)
})

test('lupinha preenche cadastro e fiscal sem tocar no preço', () => {
  const catalog = parseCatalogLookup({
    ean: '7894900011517',
    name: 'Refrigerante Coca-Cola Original PET 2L',
    brand: 'Coca-Cola',
    category: 'Bebidas',
    unit: 'UN',
    ncm: '22021000',
    cest: null,
    cest_applicable: true,
    cfop: '5102',
    origin: '0',
    icms_code: '500',
    pis_cst: '04',
    cofins_cst: '04',
    source: 'catalogo',
    already_registered_name: null,
  })
  assert.ok(catalog)
  const form = applyCatalogToProductForm(
    {
      name: '', barcode: '7894900011517', category: '', brand: '',
      unit: 'UN', is_weighed: false, cost_price: '7,50', sale_price: '10,00',
    },
    catalog,
  )
  assert.equal(form.name, 'Refrigerante Coca-Cola Original PET 2L')
  assert.equal(form.brand, 'Coca-Cola')
  assert.equal(form.category, 'Bebidas')
  assert.equal(form.cost_price, '7,50')
  assert.equal(form.sale_price, '10,00')
  const fiscal = applyCatalogToFiscalForm(emptyProductFiscalForm(), catalog)
  assert.equal(fiscal.ncm, '22021000')
  assert.equal(fiscal.icmsCode, '500')
  assert.equal(fiscal.cestApplicable, 'yes')
  assert.match(catalogFoundMessage(catalog), /sem confirmação do contador/)
  assert.equal(parseCatalogLookup(null), null)
  assert.match(catalogBarcodeProblem('123'), /inválido/)
  assert.equal(catalogBarcodeProblem('7894900011517'), '')
})

test('catálogo no banco: busca loja antes do comum e aprende ao salvar', () => {
  assert.match(migration, /create table if not exists public\.product_catalog/)
  assert.match(migration, /create table if not exists public\.store_product_catalog/)
  assert.match(migration, /lookup_product_catalog/)
  assert.match(migration, /remember_product_in_catalog/)
  assert.match(migration, /already_registered_name/)
  // Preço nunca sai do catálogo.
  const lookup = migration.slice(
    migration.indexOf('lookup_product_catalog(p_ean'),
    migration.indexOf('remember_product_in_catalog(p_product_id'),
  )
  assert.doesNotMatch(lookup, /sale_price|cost_price/)
  // Tela: lupinha ao lado do código e aprendizado ao salvar/importar.
  assert.match(app, /Buscar no catálogo de produtos/)
  assert.match(app, /lookup_product_catalog/)
  assert.match(app, /remember_product_in_catalog/)
})
