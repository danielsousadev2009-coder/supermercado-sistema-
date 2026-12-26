// Catalogo de produtos comuns por codigo de barras (pedido do Daniel,
// 25/12/2026): bipou/digitou o EAN no cadastro, clica na lupinha e o
// sistema preenche nome, marca, categoria, unidade e a parte fiscal
// sugerida. Preco de custo e de venda NUNCA vem do catalogo: quem manda
// no preco e a loja. Fiscal preenchido entra NAO confirmado, ate o
// contador validar (regra C10).

import { isValidGtin } from './product-csv.ts'
import type { ProductFiscalForm } from './product-fiscal.ts'

export type CatalogProduct = {
  ean: string
  name: string
  brand: string
  category: string
  unit: string
  ncm: string
  cest: string
  cestApplicable: '' | 'yes' | 'no'
  cfop: string
  origin: string
  icmsCode: string
  pisCst: string
  cofinsCst: string
  /** 'loja' = aprendido do cadastro da propria loja; 'catalogo' = base comum. */
  source: 'loja' | 'catalogo'
  /** Nome do produto ja cadastrado na loja com este EAN, se houver. */
  alreadyRegisteredName: string
}

export function catalogBarcodeProblem(raw: string): string {
  const barcode = raw.replace(/\D/g, '')
  if (!barcode) return 'Digite ou bipe o código de barras primeiro.'
  if (!isValidGtin(barcode)) {
    return 'Código de barras inválido: confira os números e o dígito verificador.'
  }
  return ''
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value)
}

/** Resposta da RPC lookup_product_catalog; null quando nao achou. */
export function parseCatalogLookup(value: unknown): CatalogProduct | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const ean = text(row.ean).replace(/\D/g, '')
  const name = text(row.name).trim()
  if (!ean || !name) return null
  return {
    ean,
    name,
    brand: text(row.brand),
    category: text(row.category),
    unit: text(row.unit) || 'UN',
    ncm: text(row.ncm),
    cest: text(row.cest),
    cestApplicable: row.cest_applicable === true
      ? 'yes'
      : row.cest_applicable === false
        ? 'no'
        : '',
    cfop: text(row.cfop),
    origin: text(row.origin),
    icmsCode: text(row.icms_code),
    pisCst: text(row.pis_cst),
    cofinsCst: text(row.cofins_cst),
    source: row.source === 'loja' ? 'loja' : 'catalogo',
    alreadyRegisteredName: text(row.already_registered_name),
  }
}

export type ProductFormBasics = {
  name: string
  barcode: string
  category: string
  brand: string
  unit: string
  is_weighed: boolean
}

/**
 * Preenche o cadastro a partir do catalogo sem tocar em preco, estoque
 * nem descricao digitados. Unidade KG marca pesavel; as demais nao.
 */
export function applyCatalogToProductForm<T extends ProductFormBasics>(
  form: T,
  catalog: CatalogProduct,
): T {
  const weighed = catalog.unit.toUpperCase() === 'KG'
  return {
    ...form,
    name: catalog.name,
    barcode: catalog.ean,
    category: catalog.category || form.category,
    brand: catalog.brand || form.brand,
    unit: weighed ? 'KG' : (catalog.unit.toUpperCase() || form.unit),
    is_weighed: weighed,
  }
}

/** Fiscal sugerido do catalogo: entra nao confirmado (contador valida). */
export function applyCatalogToFiscalForm(
  form: ProductFiscalForm,
  catalog: CatalogProduct,
): ProductFiscalForm {
  return {
    ...form,
    ncm: catalog.ncm || form.ncm,
    cfop: catalog.cfop || form.cfop,
    origin: catalog.origin || form.origin,
    icmsCode: catalog.icmsCode || form.icmsCode,
    pisCst: catalog.pisCst || form.pisCst,
    cofinsCst: catalog.cofinsCst || form.cofinsCst,
    cestApplicable: catalog.cestApplicable || form.cestApplicable,
    cest: catalog.cestApplicable === 'no' ? '' : catalog.cest || form.cest,
  }
}

export function catalogFoundMessage(catalog: CatalogProduct): string {
  const origin = catalog.source === 'loja'
    ? 'do catálogo da própria loja'
    : 'do catálogo de produtos comuns'
  const base = `Achei ${origin}: ${catalog.name}. Confira nome, preço e estoque antes de salvar; a parte fiscal entra sem confirmação do contador.`
  return catalog.alreadyRegisteredName
    ? `${base} Atenção: já existe "${catalog.alreadyRegisteredName}" cadastrado com este código de barras.`
    : base
}

export const catalogNotFoundMessage =
  'Não achei esse código de barras no catálogo. Cadastre na mão com nome e preço; ao salvar, ele entra no catálogo da loja para a próxima vez.'
