import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildProductsCsv,
  buildProductsCsvTemplate,
  decodeCsvBytes,
  emptyProductCsvRow,
  isValidGtin,
  parseProductsCsv,
  parsePtBrNumber,
  planProductCsvImport,
  productCsvRowToImportPayload,
} from '../src/product-csv.ts'

const app = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'App.tsx'),
  'utf8',
)
const migration = fs.readFileSync(
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..', '..', '..', 'supabase', 'migrations',
    '202612260018_catalogo_produtos_e_csv.sql',
  ),
  'utf8',
)

function sampleRow() {
  return {
    ...emptyProductCsvRow(),
    internalCode: 'prod-1',
    barcode: '7891000000007',
    name: 'Açúcar cristal; pacote "especial" 1kg',
    brand: 'União',
    category: 'Mercearia',
    ncm: '17019900',
    cest: '1700100',
    cfop: '5102',
    icmsCode: '102',
    pisCst: '07',
    pisRate: 0,
    cofinsCst: '07',
    costPrice: 3.49,
    stock: 25,
    minimumStock: 5,
    salePrice: 5.99,
    taxConfirmed: true,
    origin: 'nota de entrada — Distribuidora Exemplo',
    imageUrl: 'https://exemplo.com/acucar.png',
  }
}

test('CSV pt-BR: BOM, separador ;, vírgula decimal, acentos e aspas', () => {
  const csv = buildProductsCsv([sampleRow()])
  assert.ok(csv.startsWith('\uFEFF'))
  assert.match(csv, /Código interno;EAN\/código de barras;Descrição/)
  assert.match(csv, /3,49/)
  assert.match(csv, /5,99/)
  const parsed = parseProductsCsv(csv)
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.rows.length, 1)
  assert.equal(parsed.rows[0].name, 'Açúcar cristal; pacote "especial" 1kg')
  assert.equal(parsed.rows[0].brand, 'União')
  assert.equal(parsed.rows[0].costPrice, 3.49)
  assert.equal(parsed.rows[0].salePrice, 5.99)
  assert.equal(parsed.rows[0].taxConfirmed, true)
  assert.equal(parsed.rows[0].origin, 'nota de entrada — Distribuidora Exemplo')
  assert.equal(parsed.rows[0].imageUrl, 'https://exemplo.com/acucar.png')
})

test('modelo CSV tem cabeçalho e linha de exemplo importável', () => {
  const parsed = parseProductsCsv(buildProductsCsvTemplate())
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.rows.length, 1)
  assert.equal(parsed.rows[0].salePrice, null)
  assert.equal(parsed.rows[0].taxConfirmed, false)
})

test('números pt-BR e cabeçalhos antigos também importam', () => {
  assert.equal(parsePtBrNumber('1.234,56'), 1234.56)
  assert.equal(parsePtBrNumber('1234.56'), 1234.56)
  assert.equal(parsePtBrNumber('R$ 18,90'), 18.9)
  assert.equal(parsePtBrNumber(''), null)
  const parsed = parseProductsCsv(
    'codigo_barras,nome,preco_custo,preco_venda\n7891000000021,Feijão carioca 1kg,7.50,11.90\n',
  )
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.rows[0].name, 'Feijão carioca 1kg')
  assert.equal(parsed.rows[0].salePrice, 11.9)
})

test('erros por linha não derrubam as linhas boas', () => {
  const csv = buildProductsCsv([
    sampleRow(),
    { ...emptyProductCsvRow(), name: '', barcode: '123' },
    { ...emptyProductCsvRow(), name: 'NCM errado', ncm: '123' },
  ])
  const parsed = parseProductsCsv(csv)
  assert.equal(parsed.rows.length, 1)
  assert.equal(parsed.errors.length, 2)
  assert.equal(parsed.errors[0].row, 3)
  assert.match(parsed.errors[1].reason, /NCM/)
})

test('prévia casa por EAN depois código interno e não duplica', () => {
  const existing = [
    { id: 'prod-1', barcode: '7891000000007', name: 'Açúcar', salePrice: 5.99 },
    { id: 'prod-2', barcode: null, name: 'Sal', salePrice: 2.5 },
  ]
  const rows = [
    sampleRow(),
    { ...emptyProductCsvRow(), internalCode: 'prod-2', name: 'Sal refinado 1kg' },
    { ...emptyProductCsvRow(), barcode: '7891000000090', name: 'Produto novo', salePrice: 9.9 },
    { ...emptyProductCsvRow(), barcode: '7891000000090', name: 'Produto novo repetido' },
  ]
  const plan = planProductCsvImport(rows, existing)
  assert.equal(plan.updated.length, 2)
  assert.equal(plan.created.length, 1)
  assert.equal(plan.duplicates.length, 1)
  // Reimportar depois de cadastrar: tudo vira atualização, nada duplica.
  const after = planProductCsvImport(rows, [
    ...existing,
    { id: 'prod-3', barcode: '7891000000090', name: 'Produto novo', salePrice: 9.9 },
  ])
  assert.equal(after.created.length, 0)
  assert.equal(after.updated.length, 3)
})

test('o valor não se mexe: preço só vai para produto novo', () => {
  const row = { ...sampleRow(), salePrice: 99.99 }
  const updatePayload = productCsvRowToImportPayload(row, 'prod-1')
  assert.equal(updatePayload.preco_venda, null)
  const createPayload = productCsvRowToImportPayload(row, null)
  assert.equal(createPayload.preco_venda, 99.99)
  // E o banco também não atualiza sale_price de produto existente.
  const updateBlock = migration.slice(
    migration.indexOf('update public.products'),
    migration.indexOf('v_product_id := v_existing_id'),
  )
  assert.doesNotMatch(updateBlock, /sale_price\s*=/)
  assert.doesNotMatch(updateBlock, /\bstock\s*=/)
})

test('perfil importado entra não confirmado (C10)', () => {
  assert.match(migration, /tax_confirmed_by = case when v_fiscal_changed then null/)
  assert.match(migration, /v_origin,\s*v_icms, v_pis, v_cofins, null, null/)
  assert.match(app, /Perfil tributário importado entra aguardando confirmação do contador/)
})

test('planilha realista do Excel pt-BR: milhar, ANSI e origem fiscal', () => {
  assert.equal(parsePtBrNumber('1.000'), 1000)
  assert.equal(parsePtBrNumber('1.234.567'), 1234567)
  assert.equal(parsePtBrNumber('1.5'), 1.5)
  // Excel salva CSV comum em ANSI: acento não pode virar "A��car".
  const ansi = Buffer.from(
    'codigo_barras;nome;preco_venda\r\n7894900011517;Açúcar cristal 1kg;5,99\r\n',
    'latin1',
  )
  const parsedAnsi = parseProductsCsv(decodeCsvBytes(ansi))
  assert.equal(parsedAnsi.rows[0].name, 'Açúcar cristal 1kg')
  // "Origem" com código 0-8 é origem da mercadoria, não proveniência.
  const parsed = parseProductsCsv(
    'nome;estoque;origem\nArroz branco 5kg;1.000;0\n',
  )
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.rows[0].stock, 1000)
  assert.equal(parsed.rows[0].fiscalOrigin, '0')
  assert.equal(parsed.rows[0].origin, '')
  assert.equal(parsed.rows[0].sourceRow, 2)
  const payload = productCsvRowToImportPayload(parsed.rows[0], 'prod-1')
  assert.equal(payload.origem_mercadoria, '0')
  assert.equal(payload.linha, 2)
  // Unidade/pesável em branco não resetam o produto existente.
  assert.equal(payload.unidade, null)
  assert.equal(payload.produto_pesavel, null)
  assert.match(migration, /unit = coalesce\(v_unit, unit\)/)
  assert.match(migration, /is_weighed = coalesce\(v_weighed, is_weighed\)/)
  // CEST sem código não afirma "não aplicável" sem o contador.
  assert.match(migration, /case when nullif\(btrim\(v_row->>'cest'\), ''\) is not null\s+then true else null end/)
})

test('EAN com dígito verificador errado vira erro claro por linha', () => {
  assert.equal(isValidGtin('7894900011517'), true)
  assert.equal(isValidGtin('7894900011518'), false)
  const parsed = parseProductsCsv(
    'codigo_barras;nome\n7894900011518;Coca-Cola 2L\n7894900011517;Coca-Cola 2L\n',
  )
  assert.equal(parsed.rows.length, 1)
  assert.equal(parsed.errors.length, 1)
  assert.equal(parsed.errors[0].row, 2)
  assert.match(parsed.errors[0].reason, /dígito verificador/)
  // Modelo não traz EAN inventado.
  assert.equal(parseProductsCsv(buildProductsCsvTemplate()).rows[0].barcode, '')
})

test('reimportar sem EAN casa por nome+marca e não duplica', () => {
  const existing = [
    { id: 'prod-1', barcode: null, name: 'Arroz branco 5kg', brand: 'Tio João', salePrice: 25 },
    { id: 'prod-2', barcode: null, name: 'Arroz branco 5kg', brand: 'Camil', salePrice: 24 },
  ]
  const rows = [
    { ...emptyProductCsvRow(), name: 'arroz branco 5kg', brand: 'Tio Joao', salePrice: 99 },
    { ...emptyProductCsvRow(), name: 'Produto sem código um' },
    { ...emptyProductCsvRow(), name: 'Produto sem código dois' },
  ]
  const plan = planProductCsvImport(rows, existing)
  assert.equal(plan.updated.length, 1)
  assert.equal(plan.updated[0].existing.id, 'prod-1')
  assert.equal(plan.created.length, 2)
  assert.equal(plan.duplicates.length, 0)
  assert.match(migration, /lower\(btrim\(p\.name\)\) = lower\(v_name\)/)
})

test('tela de Produtos exporta, baixa modelo e importa com prévia', () => {
  assert.match(app, /Exportar planilha CSV de produtos/)
  assert.match(app, /Baixar modelo CSV/)
  assert.match(app, /Prévia da importação/)
  assert.match(app, /sem mexer no preço de venda/)
  assert.match(app, /import_products_spreadsheet/)
  assert.match(app, /produtos_zenira\.csv/)
})
