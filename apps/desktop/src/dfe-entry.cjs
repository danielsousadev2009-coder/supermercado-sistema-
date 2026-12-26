// Fase 2 — entrada automática de compras via distribuição DF-e.
//
// Este módulo é puro (sem rede e sem certificado): valida requisições,
// interpreta resumos/XML de NF-e recebida, controla o ritmo de consultas
// exigido pela SEFAZ e casa itens da nota com produtos da loja. Quem fala
// com a SEFAZ é o bridge (bridge-server.cjs), com o A1 local.
const zlib = require('node:zlib')

const MANIFESTATION_TYPES = Object.freeze({
  ciencia: { tpEvento: '210210', label: 'Ciência da operação', requiresJustification: false },
  confirmacao: { tpEvento: '210200', label: 'Confirmação da operação', requiresJustification: false },
  desconhecimento: { tpEvento: '210220', label: 'Desconhecimento da operação', requiresJustification: false },
  naoRealizada: { tpEvento: '210240', label: 'Operação não realizada', requiresJustification: true },
})

// NT 2014.002: após cStat 137 (nenhum documento) a próxima consulta distNSU
// só depois de 1 hora; consultar antes gera cStat 656 (consumo indevido).
const DFE_EMPTY_COOLDOWN_MS = 60 * 60 * 1000
// Entre páginas com documentos, uma pausa curta evita rajada desnecessária.
const DFE_PAGE_DELAY_MS = 1000

function onlyDigits(value) {
  return String(value || '').replace(/\D/g, '')
}

function isCnpjShape(value) {
  const cnpj = onlyDigits(value)
  return /^\d{14}$/.test(cnpj) && !/^(\d)\1{13}$/.test(cnpj)
}

function normalizeEnvironment(value) {
  const environment = String(value || '').trim().toLowerCase()
  return environment === 'homologacao' || environment === 'producao' ? environment : null
}

// Busca DF-e: leitura na SEFAZ. Produção é o ambiente útil (compras reais),
// mas nunca silenciosa: exige confirmação explícita, como a emissão.
function validateDfeSyncRequest(body) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const environment = normalizeEnvironment(input.environment)
  if (!environment) {
    return { valid: false, error: 'Informe o ambiente da busca DF-e (homologacao ou producao).' }
  }
  if (environment === 'producao' && input.productionConfirmed !== true) {
    return {
      valid: false,
      error: 'Buscar notas em produção exige confirmação explícita (productionConfirmed). Nada foi consultado.',
    }
  }
  const cnpj = onlyDigits(input.cnpj)
  if (!isCnpjShape(cnpj)) return { valid: false, error: 'Informe um CNPJ válido da loja.' }
  const uf = String(input.uf || '').trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(uf)) return { valid: false, error: 'Informe a UF da loja.' }
  const mode = input.mode === 'chave' ? 'chave' : 'nsu'
  if (mode === 'chave') {
    const accessKey = onlyDigits(input.accessKey)
    if (!/^\d{44}$/.test(accessKey)) {
      return { valid: false, error: 'Informe a chave de acesso com 44 dígitos.' }
    }
    return { valid: true, environment, cnpj, uf, mode, accessKey }
  }
  const ultNSU = String(input.ultNSU ?? '000000000000000')
  if (!/^\d{1,15}$/.test(ultNSU)) {
    return { valid: false, error: 'O último NSU deve conter até 15 dígitos.' }
  }
  return { valid: true, environment, cnpj, uf, mode, ultNSU: ultNSU.padStart(15, '0') }
}

// Manifestação é evento fiscal assinado: sempre ação explícita da tela.
// Ciência libera o XML completo; confirmação/desconhecimento/não realizada
// nunca são automáticas.
function validateManifestationRequest(body) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const environment = normalizeEnvironment(input.environment)
  if (!environment) {
    return { valid: false, error: 'Informe o ambiente da manifestação (homologacao ou producao).' }
  }
  if (environment === 'producao' && input.productionConfirmed !== true) {
    return {
      valid: false,
      error: 'Manifestação em produção exige confirmação explícita (productionConfirmed). Nada foi transmitido.',
    }
  }
  const type = String(input.type || '')
  const config = MANIFESTATION_TYPES[type]
  if (!config) {
    return { valid: false, error: 'Tipo de manifestação inválido (ciencia, confirmacao, desconhecimento ou naoRealizada).' }
  }
  const accessKey = onlyDigits(input.accessKey)
  if (!/^\d{44}$/.test(accessKey)) {
    return { valid: false, error: 'Informe a chave de acesso com 44 dígitos.' }
  }
  const cnpj = onlyDigits(input.cnpj)
  if (!isCnpjShape(cnpj)) return { valid: false, error: 'Informe um CNPJ válido da loja.' }
  const justification = String(input.justification || '').trim()
  if (config.requiresJustification && (justification.length < 15 || justification.length > 255)) {
    return { valid: false, error: 'Operação não realizada exige justificativa de 15 a 255 caracteres.' }
  }
  return {
    valid: true,
    environment,
    type,
    tpEvento: config.tpEvento,
    accessKey,
    cnpj,
    justification: justification || null,
  }
}

// Interpreta o resultado de uma página distNSU para a tela e para o cursor.
// A biblioteca não expõe o cStat: página vazia sem continuidade é o 137;
// página com documentos é o 138. Erros (656 etc.) chegam como exceção.
function classifyDistributionPage(result) {
  const items = Array.isArray(result?.itens) ? result.itens : []
  const hasMore = result?.temMais === true
  if (items.length === 0 && !hasMore) {
    return {
      cStat: '137',
      hasMore: false,
      cooldownMs: DFE_EMPTY_COOLDOWN_MS,
      message: 'Nenhuma nota nova na SEFAZ. A próxima busca fica liberada em 1 hora (limite da SEFAZ).',
    }
  }
  return {
    cStat: '138',
    hasMore,
    cooldownMs: hasMore ? DFE_PAGE_DELAY_MS : 0,
    message: hasMore
      ? 'Há mais notas na SEFAZ; a busca continua na próxima página.'
      : 'Busca concluída; todas as notas disponíveis foram recebidas.',
  }
}

// Decide se uma nova busca pode sair agora, a partir do estado persistido.
function dfeSyncDecision(state, now = Date.now()) {
  if (!state?.last_synced_at || state.has_more) return { allowed: true, waitMs: 0 }
  const last = Date.parse(state.last_synced_at)
  if (!Number.isFinite(last)) return { allowed: true, waitMs: 0 }
  const waitMs = DFE_EMPTY_COOLDOWN_MS - (now - last)
  if (waitMs <= 0) return { allowed: true, waitMs: 0 }
  return {
    allowed: false,
    waitMs,
    message: `A SEFAZ limita buscas sem notas novas; tente de novo em ${Math.ceil(waitMs / 60000)} minuto(s).`,
  }
}

function decodeXmlEntities(value) {
  return String(value || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
}

function tagValue(xml, name) {
  const match = new RegExp(`<${name}\\b[^>]*>([^<]*)</${name}>`).exec(xml || '')
  return match ? decodeXmlEntities(match[1]) : null
}

function section(xml, name) {
  const match = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(xml || '')
  return match ? match[1] : ''
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function validEan(value) {
  const ean = onlyDigits(value)
  return /^\d{8}$|^\d{12,14}$/.test(ean) && !/^0+$/.test(ean) ? ean : null
}

// Resumo (resNFe): vem antes da ciência; não traz itens.
function parseResNFe(xml) {
  const accessKey = tagValue(xml, 'chNFe')
  if (!accessKey) return null
  return {
    schema: 'resNFe',
    accessKey,
    issuerCnpj: tagValue(xml, 'CNPJ'),
    issuerName: tagValue(xml, 'xNome'),
    issuedAt: tagValue(xml, 'dhEmi'),
    total: numberOrNull(tagValue(xml, 'vNF')),
    situation: tagValue(xml, 'cSitNFe'),
    summaryOnly: true,
    items: [],
    installments: [],
  }
}

function taxGroup(itemXml, groupName) {
  const group = section(itemXml, groupName)
  if (!group) return null
  const inner = group.match(/<(ICMS|PIS|COFINS|IPI)[A-Za-z0-9]*\b[^>]*>([\s\S]*?)<\/\1[A-Za-z0-9]*>/)
  const body = inner ? inner[2] : group
  const result = {}
  for (const [xmlTag, field] of [
    ['orig', 'origem'], ['CST', 'cst'], ['CSOSN', 'csosn'],
    ['pICMS', 'aliquota'], ['pPIS', 'aliquota'], ['pCOFINS', 'aliquota'], ['pIPI', 'aliquota'],
    ['pRedBC', 'percentualReducaoBase'], ['modBC', 'modalidadeBase'],
  ]) {
    const value = tagValue(body, xmlTag)
    if (value !== null && result[field] === undefined) {
      result[field] = ['aliquota', 'percentualReducaoBase'].includes(field)
        ? numberOrNull(value)
        : value
    }
  }
  return Object.keys(result).length ? result : null
}

// XML completo (procNFe ou NFe): cabeçalho, itens já preenchidos e parcelas.
function parseIncomingNfeXml(xml) {
  const text = String(xml || '')
  if (!/<infNFe\b/.test(text)) return null
  const accessKey = text.match(/<infNFe\b[^>]*Id="NFe(\d{44})"/)?.[1] || tagValue(text, 'chNFe')
  const ide = section(text, 'ide')
  const emit = section(text, 'emit')
  const dest = section(text, 'dest')
  const total = section(text, 'ICMSTot')
  const items = []
  const detRegex = /<det\b[^>]*nItem="(\d+)"[^>]*>([\s\S]*?)<\/det>/g
  let match
  while ((match = detRegex.exec(text)) !== null) {
    const det = match[2]
    const prod = section(det, 'prod')
    const imposto = section(det, 'imposto')
    const quantity = numberOrNull(tagValue(prod, 'qCom'))
    const unitCost = numberOrNull(tagValue(prod, 'vUnCom'))
    items.push({
      itemNumber: Number(match[1]),
      supplierCode: tagValue(prod, 'cProd'),
      ean: validEan(tagValue(prod, 'cEAN')) || validEan(tagValue(prod, 'cEANTrib')),
      description: tagValue(prod, 'xProd'),
      ncm: tagValue(prod, 'NCM'),
      cest: tagValue(prod, 'CEST'),
      cfop: tagValue(prod, 'CFOP'),
      unit: tagValue(prod, 'uCom') || 'UN',
      quantity,
      unitCost,
      total: numberOrNull(tagValue(prod, 'vProd')),
      discount: numberOrNull(tagValue(prod, 'vDesc')) || 0,
      tax: {
        icms: taxGroup(imposto, 'ICMS'),
        pis: taxGroup(imposto, 'PIS'),
        cofins: taxGroup(imposto, 'COFINS'),
        ipi: taxGroup(imposto, 'IPI'),
      },
    })
  }
  const installments = []
  const dupRegex = /<dup>([\s\S]*?)<\/dup>/g
  while ((match = dupRegex.exec(text)) !== null) {
    const dueDate = tagValue(match[1], 'dVenc')
    const amount = numberOrNull(tagValue(match[1], 'vDup'))
    if (dueDate && amount !== null) installments.push({ dueDate, amount })
  }
  return {
    schema: 'procNFe',
    accessKey,
    number: tagValue(ide, 'nNF'),
    series: tagValue(ide, 'serie'),
    model: tagValue(ide, 'mod') || '55',
    issuedAt: tagValue(ide, 'dhEmi'),
    issuerCnpj: tagValue(emit, 'CNPJ') || tagValue(emit, 'CPF'),
    issuerName: tagValue(emit, 'xNome'),
    recipientCnpj: tagValue(dest, 'CNPJ') || tagValue(dest, 'CPF'),
    // Situacao pelo protocolo: 100/150 autorizada (1), 101/151/155
    // cancelada (3), 110/301/302 denegada (2). Sem protocolo, null:
    // a entrada em estoque exige situacao autorizada confirmada.
    situation: (() => {
      const prot = section(text, 'protNFe')
      const cStat = prot ? tagValue(section(prot, 'infProt') || prot, 'cStat') : null
      if (['100', '150'].includes(cStat)) return '1'
      if (['101', '151', '155'].includes(cStat)) return '3'
      if (['110', '301', '302'].includes(cStat)) return '2'
      return null
    })(),
    total: numberOrNull(tagValue(total, 'vNF')),
    productsTotal: numberOrNull(tagValue(total, 'vProd')),
    freight: numberOrNull(tagValue(total, 'vFrete')) || 0,
    discount: numberOrNull(tagValue(total, 'vDesc')) || 0,
    summaryOnly: false,
    items,
    installments,
  }
}

function decompressDocZip(base64Content) {
  return zlib.gunzipSync(Buffer.from(String(base64Content || ''), 'base64')).toString('utf8')
}

// Evento da distribuicao (resEvento/procEventoNFe): o cancelamento pelo
// emitente (110111) precisa atualizar a situacao da nota e bloquear a
// entrada; antes o evento era descartado e a nota cancelada entrava.
function parseDistributionEvent(xml) {
  if (!xml || typeof xml !== 'string') return null
  const accessKey = tagValue(xml, 'chNFe').replace(/\D/g, '')
  const eventType = tagValue(xml, 'tpEvento')
  if (accessKey.length !== 44 || !/^\d{6}$/.test(eventType)) return null
  return {
    kind: 'event',
    accessKey,
    eventType,
    description: tagValue(xml, 'descEvento') || tagValue(xml, 'xEvento') || null,
    eventAt: tagValue(xml, 'dhEvento') || tagValue(xml, 'dhRegEvento') || null,
    // tpEvento 110111 = cancelamento: situacao 3 (cancelada) da DF-e.
    situation: eventType === '110111' ? '3' : null,
  }
}

// Enriquece um item da distribuição com os dados já interpretados, para a
// web gravar nota e itens sem precisar de parser de XML no navegador.
function enrichDistributionItem(item) {
  const enriched = { ...item }
  try {
    const xml = item.xmlDecoded || (item.xmlComprimido ? decompressDocZip(item.xmlComprimido) : '')
    if (item.schema === 'resNFe') enriched.parsed = parseResNFe(xml)
    else if (item.schema === 'procNFe') enriched.parsed = parseIncomingNfeXml(xml)
    else if (xml.includes('<resEvento') || xml.includes('<procEventoNFe') ||
        xml.includes('<evento')) enriched.parsed = parseDistributionEvent(xml)
    else enriched.parsed = null
    if (enriched.parsed?.kind === 'event') {
      enriched.chaveNfe = enriched.parsed.accessKey
      enriched.tipoEvento = enriched.parsed.eventType
      enriched.descricaoEvento = enriched.parsed.description
      enriched.dataEvento = enriched.parsed.eventAt
    }
  } catch {
    enriched.parsed = null
    enriched.parseError = 'Não foi possível interpretar o XML recebido; o documento foi guardado para conferência.'
  }
  return enriched
}

// Casamento item da nota -> produto da loja: EAN primeiro; sem EAN, vínculo
// fornecedor+código já aprendido; ambíguo ou sem candidato pede escolha manual.
function matchIncomingItem(item, products, links) {
  const candidates = Array.isArray(products) ? products : []
  if (item?.ean) {
    const byEan = candidates.filter(product => onlyDigits(product.barcode) === item.ean)
    if (byEan.length === 1) return { status: 'matched', productId: byEan[0].id, via: 'ean' }
    if (byEan.length > 1) return { status: 'ambiguous', productIds: byEan.map(product => product.id), via: 'ean' }
  }
  const link = (Array.isArray(links) ? links : []).find(entry =>
    entry.supplierCode && item?.supplierCode &&
    String(entry.supplierCode) === String(item.supplierCode))
  if (link && candidates.some(product => product.id === link.productId)) {
    return { status: 'matched', productId: link.productId, via: 'supplier_code' }
  }
  return { status: 'unmatched', productId: null, via: null }
}

// Perfil pré-preenchido a partir da nota de compra. Nasce NÃO confirmado:
// tax_confirmed_by/at ficam vazios e a trava C10 continua valendo na venda.
function taxProfilePrefillFromItem(item) {
  const tax = item?.tax || {}
  const cest = /^\d{7}$/.test(String(item?.cest || '')) ? String(item.cest) : null
  return {
    ncm: /^\d{8}$/.test(String(item?.ncm || '')) ? String(item.ncm) : null,
    cest,
    cest_applicable: cest !== null,
    cfop: null, // CFOP de entrada não é CFOP de venda; contador define.
    origin: tax.icms?.origem ?? null,
    icms: tax.icms || null,
    pis: tax.pis || null,
    cofins: tax.cofins || null,
    ipi: tax.ipi || null,
    tax_confirmed_by: null,
    tax_confirmed_at: null,
  }
}

module.exports = {
  MANIFESTATION_TYPES,
  DFE_EMPTY_COOLDOWN_MS,
  DFE_PAGE_DELAY_MS,
  validateDfeSyncRequest,
  validateManifestationRequest,
  classifyDistributionPage,
  dfeSyncDecision,
  parseResNFe,
  parseDistributionEvent,
  parseIncomingNfeXml,
  decompressDocZip,
  enrichDistributionItem,
  matchIncomingItem,
  taxProfilePrefillFromItem,
}
