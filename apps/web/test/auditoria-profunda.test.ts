// Regressões da auditoria profunda (1.0.18): dinheiro half-up, milhar
// pt-BR, casas decimais, quantidade, busca sem acento, fiscal CRT/CSOSN/
// CFOP e CSV (fórmula, crédito SN, avisos da prévia).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { roundMoney, calculateChange } from '../src/pdv-calculations.ts'
import {
  parseLooseNumber, productPriceError, productStockError,
} from '../src/first-use.ts'
import { parseCartQuantity, normalizeForSearch } from '../src/pdv-cart.ts'
import { parseReceiptMoney } from '../src/receipt-format.ts'
import {
  emptyProductFiscalForm, productFiscalErrors, isAcceptedNfceCfop,
} from '../src/product-fiscal.ts'
import {
  buildProductsCsv, emptyProductCsvRow, parseProductsCsv,
  planProductCsvImport, productCsvRowToImportPayload,
} from '../src/product-csv.ts'

test('pesável 4,35 x 0,5 = 2,18 (half-up igual ao Postgres)', () => {
  assert.equal(roundMoney(4.35 * 0.5), 2.18)
  assert.equal(roundMoney(2.175), 2.18)
  assert.equal(roundMoney(1.005), 1.01)
})

test('milhar pt-BR: "1.500" = 1500; "1.5" continua decimal', () => {
  assert.equal(parseLooseNumber('1.500'), 1500)
  assert.equal(parseLooseNumber('1.5'), 1.5)
  assert.equal(parseLooseNumber('1.500,25'), 1500.25)
  assert.equal(parseReceiptMoney('1.500'), 1500)
})

test('troco com recebido "50,00" no comprovante', () => {
  assert.equal(calculateChange('50,00', 49.99), 0.01)
  assert.equal(parseReceiptMoney('50,00'), 50)
  assert.equal(parseReceiptMoney('abc'), null)
})

test('casas decimais: preço 2, estoque 3', () => {
  assert.match(productPriceError('1,234', '2,00'), /2 casas/)
  assert.equal(productPriceError('1,23', '2,00'), '')
  assert.match(productStockError('1,2345', '0'), /3 casas/)
  assert.equal(productStockError('1,234', '0,5'), '')
})

test('quantidade: unidade fracionada recusada; pesável máx 3 casas', () => {
  assert.equal(parseCartQuantity('1,5', false), null)
  assert.equal(parseCartQuantity('1.500', false), 1500)
  assert.equal(parseCartQuantity('1.500', true), 1.5)
  assert.equal(parseCartQuantity('0,1234', true), null)
  assert.equal(parseCartQuantity('0,123', true), 0.123)
})

test('busca sem acento nem caixa', () => {
  assert.equal(normalizeForSearch('AÇÚCAR União'), 'acucar uniao')
  assert.ok(normalizeForSearch('Guaraná Jesus').includes(normalizeForSearch('guarana')))
})

function fiscalForm(overrides: Partial<ReturnType<typeof emptyProductFiscalForm>>) {
  return {
    ...emptyProductFiscalForm(),
    ncm: '22021000', cfop: '5102', origin: '0', icmsCode: '102',
    pisCst: '07', cofinsCst: '07', cestApplicable: 'no' as const,
    ...overrides,
  }
}

test('CSOSN 101 proibido na NFC-e; 500 exige CFOP de ST; CFOP fora da lista', () => {
  assert.match(productFiscalErrors(fiscalForm({ icmsCode: '101' }), '1').join(','),
    /101.*383|383/)
  assert.match(productFiscalErrors(fiscalForm({ icmsCode: '500' }), '1').join(','),
    /500.*5405/)
  assert.deepEqual(
    productFiscalErrors(fiscalForm({ icmsCode: '500', cfop: '5405' }), '1'), [])
  assert.equal(isAcceptedNfceCfop('5102'), true)
  assert.equal(isAcceptedNfceCfop('6102'), false)
  assert.match(productFiscalErrors(fiscalForm({ cfop: '6102' }), '1').join(','),
    /CFOP/)
})

test('CRT 2 usa CST, não CSOSN', () => {
  assert.match(productFiscalErrors(fiscalForm({ icmsCode: '102' }), '2').join(','),
    /CST/)
  assert.deepEqual(productFiscalErrors(fiscalForm({ icmsCode: '00' }), '2'), [])
  assert.deepEqual(productFiscalErrors(fiscalForm({ icmsCode: '102' }), '1'), [])
})

test('CSV: escape de fórmula e round-trip do crédito SN', () => {
  const row = {
    ...emptyProductCsvRow(), name: '=2+2', icmsCode: '102',
    icmsCreditRate: 2.5, salePrice: 10, sourceRow: 2,
  }
  const csv = buildProductsCsv([row])
  assert.match(csv, /'=2\+2/)
  const parsed = parseProductsCsv(csv)
  assert.equal(parsed.errors.length, 0, JSON.stringify(parsed.errors))
  assert.equal(parsed.rows[0].name, '=2+2')
  assert.equal(parsed.rows[0].icmsCreditRate, 2.5)
  assert.equal(productCsvRowToImportPayload(parsed.rows[0], null)
    .aliquota_credito_sn, 2.5)
})

test('CSV: validações de importação (CFOP venda, CSOSN 101, unidade, KG)', () => {
  const header = 'nome;cfop;cst_csosn;unidade;preco_venda'
  const bad = parseProductsCsv(
    `${header}\nProduto A;6102;102;UN;10,00\nProduto B;5102;101;UN;10,00\n` +
    'Produto C;5102;102;XX;10,00\nProduto D;5102;500;UN;10,00')
  assert.ok(bad.errors.length >= 4, JSON.stringify(bad.errors))
  const kg = parseProductsCsv(`${header}\nBanana;5102;102;KG;5,99`)
  assert.equal(kg.errors.length, 0, JSON.stringify(kg.errors))
  assert.equal(kg.rows[0].weighed, true)
})

test('CSV: prévia avisa sem preço, estoque diferente e nome+marca duplicado', () => {
  const rows = [
    { ...emptyProductCsvRow(), name: 'Novo', salePrice: null, sourceRow: 2 },
    { ...emptyProductCsvRow(), name: 'Existente', barcode: '7891000100103', stock: 99, sourceRow: 3 },
    { ...emptyProductCsvRow(), name: 'Gemeo', brand: 'Marca', salePrice: 5, sourceRow: 4 },
    { ...emptyProductCsvRow(), name: 'Gemeo', brand: 'Marca', salePrice: 5, sourceRow: 5 },
  ]
  const plan = planProductCsvImport(rows, [
    { id: 'p1', barcode: '7891000100103', name: 'Existente', salePrice: 10, stock: 3 },
  ])
  const warnings = plan.warnings.join('\n')
  assert.match(warnings, /SEM preço de venda/)
  assert.match(warnings, /estoque da planilha.*NÃO será alterado/)
  assert.match(warnings, /mesmo nome e marca/)
})

test('migration 020: reserva por ambiente, duplicidade, teto, DF-e, RLS', () => {
  const sql = readFileSync(
    new URL('../../../supabase/migrations/202612260020_auditoria_profunda.sql', import.meta.url),
    'utf8',
  )
  assert.match(sql, /d\.environment = p_environment/)
  assert.match(sql, /'204', '205', '241', '539', '573'/)
  assert.match(sql, /1000000000/)
  assert.match(sql, /eventType' = '110111'/)
  assert.match(sql, /not in \('135', '136', '573'\)/)
  assert.match(sql, /aliquotaCreditoSN/)
  assert.match(sql, /current_store_role\(\) in \('owner', 'manager'\)/)
  assert.match(sql, /grant select \(id, store_id, name, created_at\) on public\.customers/)
  assert.match(sql, /drop policy if exists "owners update fiscal certificates"/)
  assert.match(sql, /cfop = '5405'/)
})
