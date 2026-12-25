// Planilha de produtos em CSV (Fase 2).
//
// A planilha acumula todos os produtos da loja — cadastrados à mão e os
// criados a partir de notas de entrada — já prontos para cadastrar, menos o
// valor de venda: importar NUNCA altera o preço de venda de produto que já
// existe ("o valor não se mexe", regra do Daniel). Produto novo entra com o
// preço da planilha se preenchido, senão zerado/pendente. O perfil
// tributário importado entra NÃO confirmado (C10): quem confirma é o
// contador, na tela Perfil Tributário.
//
// Formato: CSV compatível com Excel pt-BR (separador ";", BOM UTF-8,
// decimais com vírgula). A importação também aceita separador "," e os
// cabeçalhos antigos do modelo (codigo_barras, nome, preco_venda...), para
// a planilha exportada voltar sem retrabalho.

export type ProductCsvRow = {
  /** Código interno (id do produto). Vazio em produto novo. */
  internalCode: string
  barcode: string
  name: string
  description: string
  brand: string
  category: string
  unit: string
  weighed: boolean
  ncm: string
  cest: string
  cfop: string
  /** CST ou CSOSN do ICMS, como estiver no perfil. */
  icmsCode: string
  icmsRate: number | null
  pisCst: string
  pisRate: number | null
  cofinsCst: string
  cofinsRate: number | null
  costPrice: number | null
  stock: number | null
  minimumStock: number | null
  /** Só leitura na exportação; na importação só vale para produto novo. */
  salePrice: number | null
  taxConfirmed: boolean | null
  origin: string
  imageUrl: string
}

export const PRODUCT_CSV_COLUMNS: Array<{
  key: keyof ProductCsvRow
  header: string
  aliases: string[]
}> = [
  { key: 'internalCode', header: 'Código interno', aliases: ['codigo_interno', 'codigo', 'id'] },
  { key: 'barcode', header: 'EAN/código de barras', aliases: ['codigo_barras', 'ean', 'gtin'] },
  { key: 'name', header: 'Descrição', aliases: ['nome', 'produto', 'descricao'] },
  { key: 'description', header: 'Detalhes', aliases: ['detalhes', 'observacao'] },
  { key: 'brand', header: 'Marca', aliases: ['marca'] },
  { key: 'category', header: 'Categoria', aliases: ['categoria'] },
  { key: 'unit', header: 'Unidade', aliases: ['unidade'] },
  { key: 'weighed', header: 'Pesável (sim/não)', aliases: ['produto_pesavel', 'pesavel'] },
  { key: 'ncm', header: 'NCM', aliases: ['ncm'] },
  { key: 'cest', header: 'CEST', aliases: ['cest'] },
  { key: 'cfop', header: 'CFOP', aliases: ['cfop'] },
  { key: 'icmsCode', header: 'CST/CSOSN ICMS', aliases: ['cst_csosn', 'cst', 'csosn'] },
  { key: 'icmsRate', header: 'Alíquota ICMS (%)', aliases: ['aliquota_icms'] },
  { key: 'pisCst', header: 'CST PIS', aliases: ['cst_pis'] },
  { key: 'pisRate', header: 'Alíquota PIS (%)', aliases: ['aliquota_pis'] },
  { key: 'cofinsCst', header: 'CST COFINS', aliases: ['cst_cofins'] },
  { key: 'cofinsRate', header: 'Alíquota COFINS (%)', aliases: ['aliquota_cofins'] },
  { key: 'costPrice', header: 'Custo (R$)', aliases: ['preco_custo', 'custo'] },
  { key: 'stock', header: 'Estoque', aliases: ['estoque', 'estoque_inicial'] },
  { key: 'minimumStock', header: 'Estoque mínimo', aliases: ['estoque_minimo'] },
  { key: 'salePrice', header: 'Preço de venda (R$) — não altera produto existente', aliases: ['preco_venda'] },
  { key: 'taxConfirmed', header: 'Perfil tributário confirmado (sim/não)', aliases: ['perfil_confirmado'] },
  { key: 'origin', header: 'Origem', aliases: ['origem'] },
  { key: 'imageUrl', header: 'Imagem (URL)', aliases: ['imagem_url', 'imagem', 'foto'] },
]

const NUMERIC_KEYS = new Set<keyof ProductCsvRow>([
  'icmsRate', 'pisRate', 'cofinsRate', 'costPrice', 'stock', 'minimumStock', 'salePrice',
])

function normalizeHeader(header: string): string {
  return header
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

const HEADER_TO_KEY = new Map<string, keyof ProductCsvRow>()
for (const column of PRODUCT_CSV_COLUMNS) {
  HEADER_TO_KEY.set(normalizeHeader(column.header), column.key)
  for (const alias of column.aliases) HEADER_TO_KEY.set(normalizeHeader(alias), column.key)
}
// O cabeçalho exportado do preço de venda é longo; a forma curta também vale.
HEADER_TO_KEY.set('preco_de_venda_r', 'salePrice')

export function emptyProductCsvRow(): ProductCsvRow {
  return {
    internalCode: '', barcode: '', name: '', description: '', brand: '',
    category: '', unit: 'UN', weighed: false, ncm: '', cest: '', cfop: '',
    icmsCode: '', icmsRate: null, pisCst: '', pisRate: null, cofinsCst: '',
    cofinsRate: null, costPrice: null, stock: null, minimumStock: null,
    salePrice: null, taxConfirmed: null, origin: '', imageUrl: '',
  }
}

function formatNumber(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return ''
  return String(value).replace('.', ',')
}

function escapeCell(value: string): string {
  return /[";\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

function rowToCells(row: ProductCsvRow): string[] {
  return PRODUCT_CSV_COLUMNS.map(({ key }) => {
    const value = row[key]
    if (NUMERIC_KEYS.has(key)) return formatNumber(value as number | null)
    if (key === 'weighed') return value ? 'sim' : 'não'
    if (key === 'taxConfirmed') return value === null ? '' : value ? 'sim' : 'não'
    return String(value ?? '')
  })
}

/** CSV pt-BR: BOM UTF-8, separador ";", decimais com vírgula, CRLF. */
export function buildProductsCsv(rows: ProductCsvRow[]): string {
  const header = PRODUCT_CSV_COLUMNS.map(column => column.header)
  const lines = [header, ...rows.map(rowToCells)]
    .map(cells => cells.map(escapeCell).join(';'))
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}

/** Modelo vazio para download: cabeçalho + uma linha de exemplo. */
export function buildProductsCsvTemplate(): string {
  const example: ProductCsvRow = {
    ...emptyProductCsvRow(),
    barcode: '7891000000001',
    name: 'Arroz branco tipo 1 5kg',
    brand: 'Marca exemplo',
    category: 'Mercearia',
    unit: 'UN',
    ncm: '10063021',
    cfop: '5102',
    icmsCode: '102',
    pisCst: '07',
    cofinsCst: '07',
    costPrice: 18.9,
    stock: 10,
    minimumStock: 2,
    salePrice: null,
    taxConfirmed: false,
    origin: 'manual',
  }
  return buildProductsCsv([example])
}

export type ParsedProductCsv = {
  rows: ProductCsvRow[]
  /** Erros por linha da planilha (1 = cabeçalho). */
  errors: Array<{ row: number; reason: string }>
}

/** Aceita "1.234,56", "1234,56", "1234.56" e "18". Vazio vira null. */
export function parsePtBrNumber(raw: string): number | null {
  const text = raw.trim().replace(/^R\$\s*/i, '')
  if (!text) return null
  const normalized = text.includes(',')
    ? text.replaceAll('.', '').replace(',', '.')
    : text
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

function parseYesNo(raw: string): boolean | null {
  const text = normalizeHeader(raw)
  if (!text) return null
  if (['sim', 's', '1', 'true', 'x'].includes(text)) return true
  if (['nao', 'n', '0', 'false'].includes(text)) return false
  return null
}

function splitCsvLine(line: string, separator: string): string[] {
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') { current += '"'; i++ } else quoted = false
      } else current += char
    } else if (char === '"') quoted = true
    else if (char === separator) { cells.push(current); current = '' }
    else current += char
  }
  cells.push(current)
  return cells
}

function splitCsvRecords(text: string): string[] {
  const records: string[] = []
  let current = ''
  let quoted = false
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  for (let i = 0; i < normalized.length; i++) {
    const char = normalized[i]
    if (char === '"') {
      quoted = !quoted
      current += char
    } else if (char === '\n' && !quoted) {
      records.push(current)
      current = ''
    } else current += char
  }
  if (current.trim() !== '') records.push(current)
  return records
}

/**
 * Lê a planilha (exportada daqui, do modelo ou antiga). Separador ";" ou
 * "," detectado pelo cabeçalho. Linhas inválidas viram erro por linha e não
 * entram em `rows`.
 */
export function parseProductsCsv(text: string): ParsedProductCsv {
  const records = splitCsvRecords(text)
  if (records.length === 0) {
    return { rows: [], errors: [{ row: 1, reason: 'A planilha está vazia.' }] }
  }
  const separator = records[0].includes(';') ? ';' : ','
  const headers = splitCsvLine(records[0], separator)
  const keys = headers.map(header => HEADER_TO_KEY.get(normalizeHeader(header)) ?? null)
  if (!keys.includes('name')) {
    return {
      rows: [],
      errors: [{ row: 1, reason: 'Cabeçalho sem a coluna Descrição (ou nome). Baixe o modelo e tente de novo.' }],
    }
  }

  const rows: ProductCsvRow[] = []
  const errors: ParsedProductCsv['errors'] = []
  for (let index = 1; index < records.length; index++) {
    const lineNumber = index + 1
    if (records[index].trim() === '') continue
    const cells = splitCsvLine(records[index], separator)
    const row = emptyProductCsvRow()
    let rowError = ''
    keys.forEach((key, cellIndex) => {
      if (!key) return
      const raw = (cells[cellIndex] ?? '').trim()
      if (NUMERIC_KEYS.has(key)) {
        if (raw === '') return
        const value = parsePtBrNumber(raw)
        if (value === null || value < 0) {
          rowError ||= `Valor inválido em "${headers[cellIndex]}": "${raw}".`
        } else {
          ;(row as Record<string, unknown>)[key] = value
        }
      } else if (key === 'weighed') {
        row.weighed = parseYesNo(raw) ?? row.weighed
      } else if (key === 'taxConfirmed') {
        row.taxConfirmed = parseYesNo(raw)
      } else {
        ;(row as Record<string, unknown>)[key] = raw
      }
    })
    row.barcode = row.barcode.replace(/\D/g, '')
    row.ncm = row.ncm.replace(/\D/g, '')
    row.cest = row.cest.replace(/\D/g, '')
    row.cfop = row.cfop.replace(/\D/g, '')
    row.unit = (row.unit || 'UN').toUpperCase()
    if (row.weighed) row.unit = 'KG'
    if (!row.name) rowError ||= 'Descrição obrigatória.'
    if (row.barcode && !/^\d{8}$|^\d{12,14}$/.test(row.barcode)) {
      rowError ||= `EAN/código de barras inválido: "${row.barcode}".`
    }
    if (row.ncm && !/^\d{8}$/.test(row.ncm)) rowError ||= `NCM deve ter 8 dígitos: "${row.ncm}".`
    if (row.cest && !/^\d{7}$/.test(row.cest)) rowError ||= `CEST deve ter 7 dígitos: "${row.cest}".`
    if (row.cfop && !/^\d{4}$/.test(row.cfop)) rowError ||= `CFOP deve ter 4 dígitos: "${row.cfop}".`
    if (rowError) errors.push({ row: lineNumber, reason: rowError })
    else rows.push(row)
  }
  return { rows, errors }
}

export type ExistingProductForCsv = {
  id: string
  barcode: string | null
  name: string
  salePrice: number
}

export type ProductCsvImportPlan = {
  created: ProductCsvRow[]
  updated: Array<{ row: ProductCsvRow; existing: ExistingProductForCsv }>
  /** Linhas repetidas dentro da própria planilha (mesmo EAN/código). */
  duplicates: Array<{ row: ProductCsvRow; reason: string }>
}

/**
 * Prévia da importação: casa por EAN e depois por código interno. Quem já
 * existe é atualizado nos dados cadastrais/fiscais — o preço de venda da
 * planilha é ignorado para ele. Repetir a importação não duplica: na
 * segunda vez tudo casa com o que já existe.
 */
export function planProductCsvImport(
  rows: ProductCsvRow[],
  existing: ExistingProductForCsv[],
): ProductCsvImportPlan {
  const byBarcode = new Map<string, ExistingProductForCsv>()
  const byId = new Map<string, ExistingProductForCsv>()
  for (const product of existing) {
    byId.set(product.id, product)
    if (product.barcode) byBarcode.set(product.barcode, product)
  }
  const plan: ProductCsvImportPlan = { created: [], updated: [], duplicates: [] }
  const seen = new Set<string>()
  for (const row of rows) {
    const identity = row.barcode || row.internalCode || `nome:${row.name.toLowerCase()}`
    if (seen.has(identity)) {
      plan.duplicates.push({ row, reason: 'Linha repetida na planilha (mesmo EAN/código); só a primeira entra.' })
      continue
    }
    seen.add(identity)
    const match = (row.barcode && byBarcode.get(row.barcode))
      || (row.internalCode && byId.get(row.internalCode))
      || null
    if (match) plan.updated.push({ row, existing: match })
    else plan.created.push(row)
  }
  return plan
}

/** Linha pronta para a RPC de importação (preço só para produto novo). */
export function productCsvRowToImportPayload(
  row: ProductCsvRow,
  existingId: string | null,
): Record<string, unknown> {
  return {
    codigo_interno: existingId ?? row.internalCode ?? '',
    codigo_barras: row.barcode,
    nome: row.name,
    descricao: row.description,
    marca: row.brand,
    categoria: row.category,
    unidade: row.unit,
    produto_pesavel: row.weighed ? 'sim' : 'não',
    ncm: row.ncm,
    cest: row.cest,
    cfop: row.cfop,
    cst_csosn: row.icmsCode,
    aliquota_icms: row.icmsRate,
    cst_pis: row.pisCst,
    aliquota_pis: row.pisRate,
    cst_cofins: row.cofinsCst,
    aliquota_cofins: row.cofinsRate,
    preco_custo: row.costPrice,
    estoque: row.stock,
    estoque_minimo: row.minimumStock,
    // O valor não se mexe: produto existente não recebe preço da planilha.
    preco_venda: existingId ? null : row.salePrice,
    imagem_url: row.imageUrl,
  }
}
