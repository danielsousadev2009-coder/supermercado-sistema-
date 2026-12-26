import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  parseLooseNumber, productPriceError, productStockError,
} from '../src/first-use.ts'
import {
  checkCfop, checkCest, checkNcm, emptyProductFiscalForm,
  productFiscalChanged, productFiscalErrors, productFiscalFormFromProfile,
  productFiscalHasInput, productFiscalProfilePayload,
  simplesNacionalFiscalSuggestion,
} from '../src/product-fiscal.ts'

const app = fs.readFileSync(path.resolve(import.meta.dirname, '../src/App.tsx'), 'utf8')

test('nome + valor cadastram: fiscal vazio nao trava e nao grava perfil', () => {
  const fiscal = emptyProductFiscalForm()
  assert.equal(productFiscalHasInput(fiscal), false)
  assert.equal(productFiscalChanged(fiscal, null), false)
  assert.deepEqual(productFiscalErrors(fiscal), [])
  assert.equal(productPriceError('', '8,00'), '')
  assert.equal(productPriceError('0', '8'), '')
  assert.match(app, /Parte fiscal \(opcional para cadastrar\)/)
  assert.match(app, /Só nome e preço de venda já cadastram o produto e ele vende no PDV/)
  assert.match(app, /Sem fornecedor e sem nota também cadastra/)
})

test('estoque inicial/atual aceita virgula e nao vira zero em silencio', () => {
  assert.equal(parseLooseNumber('9'), 9)
  assert.equal(parseLooseNumber('9,5'), 9.5)
  assert.equal(parseLooseNumber('1.234,56'), 1234.56)
  assert.equal(parseLooseNumber(''), 0)
  assert.equal(productStockError('9', '0'), '')
  assert.equal(productStockError('', ''), '')
  assert.match(productStockError('-1', '0'), /Estoque inválido/)
  assert.match(productStockError('abc', '0'), /Estoque inválido/)
  // Estoque salva pela RPC com movimentacao, no cadastro e na edicao.
  assert.match(app, /p_reason: 'Estoque inicial'/)
  assert.match(app, /p_reason: 'Ajuste pelo cadastro'/)
  assert.match(app, /Estoque inicial \(já existe na loja\)/)
  assert.match(app, /Estoque atual na loja/)
  assert.match(app, /const stockValue = parseLooseNumber\(form\.stock\)/)
  assert.doesNotMatch(app, /Estoque inicial'\}<input type="number"/)
})

test('fiscal simples: padrao Simples + NCM gera perfil nao confirmado', () => {
  const fiscal = {
    ...simplesNacionalFiscalSuggestion(emptyProductFiscalForm()),
    ncm: '21069090',
  }
  assert.equal(fiscal.cfop, '5102')
  assert.equal(fiscal.icmsCode, '102')
  assert.deepEqual(productFiscalErrors(fiscal), [])
  assert.equal(productFiscalChanged(fiscal, null), true)
  const payload = productFiscalProfilePayload(fiscal, 'produto-1', '1')
  assert.equal(payload.ncm, '21069090')
  assert.deepEqual(payload.icms, { csosn: '102' })
  assert.deepEqual(payload.pis, { cst: '07' })
  assert.deepEqual(payload.cofins, { cst: '07' })
  assert.equal(payload.cest_applicable, false)
  // Nunca confirmado pelo cadastro: producao continua exigindo contador.
  assert.equal(payload.tax_confirmed_by, null)
  assert.equal(payload.tax_confirmed_at, null)
})

test('editar fiscal derruba confirmacao e preserva grupos avancados', () => {
  const existing = {
    product_id: 'produto-1',
    ncm: '21069090', cfop: '5102', origin: '0',
    cest: null, cest_applicable: false,
    icms: { csosn: '102' }, pis: { cst: '07' }, cofins: { cst: '07' },
    pis_st: { aliquota: 1 }, ipi: null, ii: null, icms_uf_dest: null,
    ibs_cbs: null, imposto_seletivo: null, cofins_st: null,
    tax_confirmed_by: 'contador', tax_confirmed_at: '2026-12-25T00:00:00Z',
    updated_at: '2026-12-25T00:00:00Z',
  }
  const form = productFiscalFormFromProfile(existing)
  assert.equal(productFiscalChanged(form, existing), false)
  const changed = { ...form, ncm: '22021000' }
  assert.equal(productFiscalChanged(changed, existing), true)
  const payload = productFiscalProfilePayload(changed, 'produto-1', '1', existing)
  assert.equal(payload.tax_confirmed_by, null)
  assert.deepEqual(payload.pis_st, { aliquota: 1 })
  assert.equal('updated_at' in payload, false)
})

test('checks campo a campo do fiscal enquanto digita', () => {
  assert.equal(checkNcm('').ok, true)
  assert.equal(checkNcm('2106').ok, false)
  assert.equal(checkNcm('21069090').ok, true)
  assert.equal(checkCfop('6102').ok, false)
  assert.equal(checkCfop('5102').ok, true)
  assert.equal(checkCest('', 'yes').ok, false)
  assert.equal(checkCest('', 'no').ok, true)
  assert.equal(checkCest('0300100', 'yes').ok, true)
  assert.match(app, /checkNcm\(fiscalForm\.ncm\)/)
  assert.match(app, /checkCfop\(form\.cfop\)/)
})

test('CSOSN 101 tem campo de aliquota de credito no Perfil Tributario', () => {
  assert.match(app, /\[.900., .101.\]\.includes\(form\.icmsCode\)/)
  assert.match(app, /pCredSN/)
})

test('homologacao nao trava por falta de confirmacao; producao trava', () => {
  assert.match(
    app,
    /\{ requireConfirmation: nfceEnvironment === 'producao' \}/,
  )
  assert.match(app, /Homologacao exige os campos do perfil/)
  assert.match(
    app,
    /\.\.\.\(requireConfirmation\s*\n?\s*\? \['confirmação do contador ou responsável fiscal'\]/,
  )
})

test('producao separada: CSC, contadores, teste guiado sem emitir', () => {
  assert.match(app, /Produção é separada da homologação: salve aqui o CSC de produção/)
  assert.match(app, /o teste só consulta o serviço, não emite/)
  assert.match(app, /function changeNfceEnvironment/)
  assert.match(app, /setNfceCscId\(''\)/)
  assert.match(app, /nfceNumberingSaved\[environment\]/)
  assert.match(app, /Marque a confirmação explícita de produção antes de consultar a SEFAZ em produção/)
})

test('checkbox revisado pelo contador confirma so com marcacao explicita', () => {
  const fiscal = {
    ...simplesNacionalFiscalSuggestion(emptyProductFiscalForm()),
    ncm: '22021000', cfop: '5405', icmsCode: '500',
    pisCst: '04', cofinsCst: '04', cestApplicable: 'yes' as const, cest: '0302100',
  }
  const confirmado = productFiscalProfilePayload(fiscal, 'produto-1', '1', null, 'usuario-1')
  assert.equal(confirmado.tax_confirmed_by, 'usuario-1')
  assert.ok(confirmado.tax_confirmed_at)
  // Sem o checkbox (catalogo/CSV/edicao comum): nunca auto-confirma.
  assert.equal(productFiscalProfilePayload(fiscal, 'produto-1', '1').tax_confirmed_by, null)
  assert.match(app, /Já revisado pelo contador ou responsável fiscal/)
  assert.match(app, /setFiscalReviewed\(false\)/)
})
