'use strict'

// DANFE NFC-e termico 80mm com QR Code VETORIAL.
// A biblioteca gerava PNG de 150px esticado para ~46mm: na Epson TM-T20X
// (203dpi) cada modulo caia entre pixels e o QR saia borrado/cinza.
// Aqui cada modulo e um retangulo vetorial preto sobre branco, com zona
// de silencio de 4 modulos: nitido em qualquer resolucao de impressao.

const PDFDocument = require('pdfkit')
const QRCode = require('qrcode')

const PAGE_W = 226.77 // 80mm em pontos
const MARGIN = 11.34 // 4mm
const CONTENT_W = PAGE_W - MARGIN * 2
const QR_SIZE_PT = 119.06 // 42mm
const QR_QUIET_MODULES = 4

function xmlValue(xml, name) {
  const match = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(xml || '')
  return match ? match[1].trim() : ''
}

function xmlBlock(xml, name) {
  const match = new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?</${name}>`).exec(xml || '')
  return match ? match[0] : ''
}

function decodeXml(text) {
  return String(text || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function money(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '0,00'
  return number.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function quantity(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '0'
  return number.toLocaleString('pt-BR', { maximumFractionDigits: 4 })
}

function formatCnpj(cnpj) {
  const digits = String(cnpj || '').replace(/\D/g, '')
  if (digits.length !== 14) return digits
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`
}

function formatDateTime(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso || ''
  return date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })
}

function formatDateParts(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return { date: iso || '', time: '' }
  const options = { timeZone: 'America/Sao_Paulo' }
  return {
    date: date.toLocaleDateString('pt-BR', options),
    time: date.toLocaleTimeString('pt-BR', { ...options, hour12: false }),
  }
}

const PAYMENT_LABELS = {
  '01': 'Dinheiro', '02': 'Cheque', '03': 'Cartão de crédito',
  '04': 'Cartão de débito', '05': 'Crédito loja', '10': 'Vale alimentação',
  '11': 'Vale refeição', '12': 'Vale presente', '13': 'Vale combustível',
  '15': 'Boleto', '16': 'Depósito', '17': 'Pix', '18': 'Transferência',
  '19': 'Cashback', '90': 'Sem pagamento', '99': 'Outros',
}

function parseNfceXml(xml) {
  const infNFe = xmlBlock(xml, 'infNFe')
  const ide = xmlBlock(infNFe, 'ide')
  const emit = xmlBlock(infNFe, 'emit')
  const ender = xmlBlock(emit, 'enderEmit')
  const dest = xmlBlock(infNFe, 'dest')
  const total = xmlBlock(xmlBlock(infNFe, 'total'), 'ICMSTot')
  const prot = xmlBlock(xml, 'infProt')
  const supl = xmlBlock(xml, 'infNFeSupl')
  const items = [...infNFe.matchAll(/<det\b[^>]*>([\s\S]*?)<\/det>/g)].map(match => {
    const prod = xmlBlock(match[1], 'prod')
    return {
      code: decodeXml(xmlValue(prod, 'cProd')),
      name: decodeXml(xmlValue(prod, 'xProd')),
      quantity: xmlValue(prod, 'qCom'),
      unit: decodeXml(xmlValue(prod, 'uCom')),
      unitPrice: xmlValue(prod, 'vUnCom'),
      total: xmlValue(prod, 'vProd'),
    }
  })
  const payments = [...infNFe.matchAll(/<detPag>([\s\S]*?)<\/detPag>/g)].map(match => ({
    label: PAYMENT_LABELS[xmlValue(match[1], 'tPag')] || 'Pagamento',
    value: xmlValue(match[1], 'vPag'),
  }))
  const qrMatch = /<qrCode>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/qrCode>/.exec(supl)
  return {
    accessKey: (infNFe.match(/Id="NFe(\d{44})"/) || [])[1] || xmlValue(prot, 'chNFe'),
    environment: xmlValue(ide, 'tpAmb'),
    series: xmlValue(ide, 'serie'),
    number: xmlValue(ide, 'nNF'),
    issuedAt: xmlValue(ide, 'dhEmi'),
    issuerTradeName: decodeXml(xmlValue(emit, 'xFant')),
    issuerLegalName: decodeXml(xmlValue(emit, 'xNome')),
    issuerName: decodeXml(xmlValue(emit, 'xFant') || xmlValue(emit, 'xNome')),
    issuerCnpj: xmlValue(emit, 'CNPJ'),
    issuerIe: xmlValue(emit, 'IE'),
    issuerAddress: [
      decodeXml(xmlValue(ender, 'xLgr')), decodeXml(xmlValue(ender, 'nro')),
      decodeXml(xmlValue(ender, 'xBairro')),
      `${decodeXml(xmlValue(ender, 'xMun'))}/${xmlValue(ender, 'UF')}`,
    ].filter(Boolean).join(', '),
    consumer: decodeXml(xmlValue(dest, 'xNome')),
    consumerDoc: xmlValue(dest, 'CPF') || xmlValue(dest, 'CNPJ'),
    items,
    payments,
    change: xmlValue(xmlBlock(infNFe, 'pag'), 'vTroco'),
    productsTotal: xmlValue(total, 'vProd'),
    discount: xmlValue(total, 'vDesc'),
    total: xmlValue(total, 'vNF'),
    approxTaxes: xmlValue(total, 'vTotTrib'),
    complementaryInfo: decodeXml(xmlValue(xmlBlock(infNFe, 'infAdic'), 'infCpl')),
    protocol: xmlValue(prot, 'nProt'),
    authorizedAt: xmlValue(prot, 'dhRecbto'),
    qrCodeUrl: qrMatch ? qrMatch[1].trim() : '',
    urlChave: xmlValue(supl, 'urlChave'),
  }
}

// Desenha o QR como retangulos vetoriais alinhados a grade de modulos.
function drawQrCodeVector(doc, text, x, y, sizePt) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' })
  const modules = qr.modules.size
  const totalModules = modules + QR_QUIET_MODULES * 2
  const modulePt = sizePt / totalModules
  doc.save()
  doc.rect(x, y, sizePt, sizePt).fill('#ffffff')
  doc.fillColor('#000000')
  for (let row = 0; row < modules; row += 1) {
    let col = 0
    while (col < modules) {
      if (!qr.modules.data[row * modules + col]) { col += 1; continue }
      let run = 1
      while (col + run < modules && qr.modules.data[row * modules + col + run]) run += 1
      doc.rect(
        x + (col + QR_QUIET_MODULES) * modulePt,
        y + (row + QR_QUIET_MODULES) * modulePt,
        run * modulePt,
        modulePt,
      ).fill('#000000')
      col += run
    }
  }
  doc.restore()
  return { modules, modulePt }
}

function applyDisplayItems(data, options) {
  // XML antigo (sem xFant): nome fantasia atual da loja vem da tela.
  const trade = typeof options?.displayTradeName === 'string'
    ? options.displayTradeName.trim().slice(0, 60) : ''
  if (trade) { data.issuerTradeName = trade; data.issuerName = trade }
  const display = Array.isArray(options?.displayItems) ? options.displayItems : []
  // Homologacao: o XML leva texto fixo no 1o item (rejeicao 373), mas o
  // DANFE impresso mostra o nome REAL de todos os produtos da venda.
  data.items = data.items.map((item, index) => {
    const real = display[index]
    const name = typeof real === 'string' ? real : real?.name
    return name ? { ...item, name: String(name) } : item
  })
  return data
}

async function generateNfceDanfePdf(authorizedXml, options = {}) {
  const data = applyDisplayItems(parseNfceXml(authorizedXml), options)
  if (!data.accessKey || !data.qrCodeUrl) {
    throw new Error('XML autorizado sem chave ou QR Code para gerar o DANFE NFC-e.')
  }
  // Duas passadas: mede o conteudo e gera pagina com altura EXATA
  // (sem palmo de papel branco no topo nem no fim).
  const render = pageHeight => {
  const doc = new PDFDocument({
    size: [PAGE_W, pageHeight],
    margin: 0,
    bufferPages: true,
  })
  const chunks = []
  const done = new Promise((resolve, reject) => {
    doc.on('data', chunk => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })

  let y = MARGIN
  const center = (text, size = 7, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor('#000000')
    const height = doc.heightOfString(text, { width: CONTENT_W })
    doc.text(text, MARGIN, y, { width: CONTENT_W, align: 'center' })
    y += height + 3
  }
  const separator = () => {
    doc.save().strokeColor('#000000').lineWidth(0.5)
      .moveTo(MARGIN, y).lineTo(PAGE_W - MARGIN, y).stroke().restore()
    y += 6
  }
  const row = (left, right, size = 7, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor('#000000')
    doc.text(left, MARGIN, y, { width: CONTENT_W * 0.68 })
    doc.text(right, MARGIN + CONTENT_W * 0.68, y, { width: CONTENT_W * 0.32, align: 'right' })
    y += size + 3
  }

  const issued = formatDateParts(data.issuedAt)
  center(data.issuerName.toUpperCase(), 11, true)
  if (data.issuerLegalName && data.issuerLegalName.toLowerCase() !== data.issuerName.toLowerCase()) center(data.issuerLegalName, 6)
  center(`CNPJ ${formatCnpj(data.issuerCnpj)}${data.issuerIe ? `  IE ${data.issuerIe}` : ''}`, 7)
  if (data.issuerAddress) center(data.issuerAddress, 6)
  center(`NFC-e nº ${data.number}  Série ${data.series}`, 7, true)
  center('Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica', 6)
  if (data.environment === '2') {
    center('EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL', 7, true)
  }
  separator()
  row(`Data: ${issued.date}`, `Hora: ${issued.time}`, 7)
  row(
    data.consumer || data.consumerDoc
      ? `Consumidor: ${data.consumer || data.consumerDoc}`
      : 'Consumidor não identificado',
    '', 6,
  )
  separator()
  // Tabela no modelo do Daniel: # DESCRIÇÃO | QTD | VL. UNIT | VL. TOTAL
  const col = [0, 14, 102, 130, 162, CONTENT_W]
  const tableRow = (cells, bold = false, size = 7) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor('#000000')
    const heights = cells.map((cell, i) => doc.heightOfString(String(cell), {
      width: col[i + 1] - col[i] - 2,
    }))
    cells.forEach((cell, i) => {
      doc.text(String(cell), MARGIN + col[i], y, {
        width: col[i + 1] - col[i] - 2,
        align: i >= 2 ? 'right' : 'left',
      })
    })
    y += Math.max(...heights) + 3
  }
  tableRow(['#', 'DESCRIÇÃO', 'QTD', 'VL. UNIT', 'VL. TOTAL'], true, 6.5)
  data.items.forEach((item, index) => {
    tableRow([
      String(index + 1),
      `${item.name}${item.unit ? ` (${item.unit})` : ''}`,
      quantity(item.quantity),
      money(item.unitPrice),
      money(item.total),
    ])
  })
  separator()
  if (Number(data.discount) > 0) {
    row('Total dos produtos', money(data.productsTotal))
    row('Desconto', `- ${money(data.discount)}`)
  }
  row('TOTAL', money(data.total), 13, true)
  y += 2
  for (const payment of data.payments) {
    row(`Forma de pagamento: ${payment.label}`, '', 7)
    row('Valor pago:', money(payment.value), 7)
  }
  if (Number(data.change) > 0) row('Troco:', money(data.change), 7, true)
  if (Number(data.approxTaxes) > 0) {
    row('Tributos aproximados:', money(data.approxTaxes), 6)
  }
  if (data.complementaryInfo) center(data.complementaryInfo, 6)
  separator()
  center('OBRIGADO PELA SUA VISITA!', 8, true)
  center('Consulte pela chave de acesso em:', 6)
  center(data.urlChave || 'www.sefaz.ma.gov.br/nfce/consulta', 6)
  center(data.accessKey.replace(/(\d{4})(?=\d)/g, '$1 '), 6, true)
  if (data.protocol) {
    center(`Protocolo de autorização: ${data.protocol}`, 6)
    center(`Data de autorização: ${formatDateTime(data.authorizedAt)}`, 6)
  }
  y += 4
  const qrX = (PAGE_W - QR_SIZE_PT) / 2
  drawQrCodeVector(doc, data.qrCodeUrl, qrX, y, QR_SIZE_PT)
  y += QR_SIZE_PT + 6
  center(data.environment === '2'
    ? 'NFC-e emitida em homologação - sem valor fiscal'
    : 'Consulte a NFC-e pelo QR Code', 6)

  doc.end()
  return { done, contentHeight: Math.ceil(y + MARGIN / 2) }
  }
  const measured = render(2000)
  await measured.done
  const exact = render(measured.contentHeight)
  return exact.done
}

function escapeHtml(text) {
  return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// DANFE para IMPRESSAO termica: HTML branco/preto com QR SVG vetorial.
// Imprimir o PDF pelo visualizador do Chromium (loadFile + print) imprime
// o fundo escuro do visualizador: foi o retangulo preto gigante da foto
// da loja. HTML imprime so o cupom, fundo branco, sem escala.
async function generateNfceDanfeHtml(authorizedXml, options = {}) {
  const data = applyDisplayItems(parseNfceXml(authorizedXml), options)
  if (!data.accessKey || !data.qrCodeUrl) {
    throw new Error('XML autorizado sem chave ou QR Code para gerar o DANFE NFC-e.')
  }
  const qrSvg = await QRCode.toString(data.qrCodeUrl, {
    type: 'svg', margin: QR_QUIET_MODULES, errorCorrectionLevel: 'M',
    color: { dark: '#000000', light: '#ffffff' },
  })
  const issued = formatDateParts(data.issuedAt)
  const items = data.items.map((item, index) =>
    `<tr><td>${index + 1}</td><td>${escapeHtml(item.name)}${item.unit ? ` (${escapeHtml(item.unit)})` : ''}</td>` +
    `<td class="num">${quantity(item.quantity)}</td><td class="num">${money(item.unitPrice)}</td>` +
    `<td class="num">${money(item.total)}</td></tr>`).join('')
  const payments = data.payments.map(payment =>
    `<div>Forma de pagamento: ${escapeHtml(payment.label)}</div>` +
    `<div class="row"><span>Valor pago:</span><span>${money(payment.value)}</span></div>`).join('')
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><style>
@page { size: 80mm auto; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { padding: 0 4mm 2mm; width: 80mm; background: #ffffff; color: #000000;
  font-family: Arial, Helvetica, sans-serif; font-size: 9pt; line-height: 1.35; }
.center { text-align: center; } .bold { font-weight: bold; } .small { font-size: 7.5pt; }
.store { font-size: 12pt; font-weight: bold; text-transform: uppercase; }
.sep { border-top: 1px dashed #000; margin: 2mm 0; }
.row { display: flex; justify-content: space-between; gap: 4mm; }
table { width: 100%; border-collapse: collapse; font-size: 8.5pt; }
th, td { padding: 0.6mm 0.4mm; vertical-align: top; text-align: left; }
th { font-size: 7.5pt; }
.num { text-align: right; white-space: nowrap; }
.total { font-size: 16pt; font-weight: bold; margin: 1.5mm 0; }
.thanks { font-size: 10pt; font-weight: bold; margin-top: 2mm; }
.qr { width: 42mm; height: 42mm; margin: 2mm auto; display: block; background: #ffffff; }
.qr svg { width: 100%; height: 100%; display: block; }
.key { word-break: break-all; }
</style></head><body>
<div class="center store">${escapeHtml(data.issuerName)}</div>
${data.issuerLegalName && data.issuerLegalName.toLowerCase() !== data.issuerName.toLowerCase() ? `<div class="center small">${escapeHtml(data.issuerLegalName)}</div>` : ''}
<div class="center small">CNPJ ${formatCnpj(data.issuerCnpj)}${data.issuerIe ? `&nbsp;&nbsp;IE ${escapeHtml(data.issuerIe)}` : ''}</div>
${data.issuerAddress ? `<div class="center small">${escapeHtml(data.issuerAddress)}</div>` : ''}
<div class="center bold">NFC-e nº ${escapeHtml(data.number)}&nbsp;&nbsp;Série ${escapeHtml(data.series)}</div>
<div class="center small">Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica</div>
${data.environment === '2' ? '<div class="center bold">EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL</div>' : ''}
<div class="sep"></div>
<div class="row"><span>Data: ${escapeHtml(issued.date)}</span><span>Hora: ${escapeHtml(issued.time)}</span></div>
<div class="small">${data.consumer || data.consumerDoc ? `Consumidor: ${escapeHtml(data.consumer || data.consumerDoc)}` : 'Consumidor não identificado'}</div>
<div class="sep"></div>
<table><thead><tr><th>#</th><th>DESCRIÇÃO</th><th class="num">QTD</th><th class="num">VL. UNIT</th><th class="num">VL. TOTAL</th></tr></thead>
<tbody>${items}</tbody></table>
<div class="sep"></div>
${Number(data.discount) > 0 ? `<div class="row"><span>Total dos produtos</span><span>${money(data.productsTotal)}</span></div>
<div class="row"><span>Desconto</span><span>- ${money(data.discount)}</span></div>` : ''}
<div class="row total"><span>TOTAL</span><span>${money(data.total)}</span></div>
${payments}
${Number(data.change) > 0 ? `<div class="row bold"><span>Troco:</span><span>${money(data.change)}</span></div>` : ''}
${Number(data.approxTaxes) > 0 ? `<div class="row small"><span>Tributos aproximados:</span><span>${money(data.approxTaxes)}</span></div>` : ''}
${data.complementaryInfo ? `<div class="small">${escapeHtml(data.complementaryInfo)}</div>` : ''}
<div class="sep"></div>
<div class="center thanks">OBRIGADO PELA SUA VISITA!</div>
<div class="center small">Consulte pela chave de acesso em:</div>
<div class="center small">${escapeHtml(data.urlChave || 'www.sefaz.ma.gov.br/nfce/consulta')}</div>
<div class="center small bold key">${data.accessKey.replace(/(\d{4})(?=\d)/g, '$1 ')}</div>
${data.protocol ? `<div class="center small">Protocolo de autorização: ${escapeHtml(data.protocol)}</div>
<div class="center small">Data de autorização: ${escapeHtml(formatDateTime(data.authorizedAt))}</div>` : ''}
<div class="qr">${qrSvg}</div>
<div class="center small">${data.environment === '2' ? 'NFC-e emitida em homologação - sem valor fiscal' : 'Consulte a NFC-e pelo QR Code'}</div>
</body></html>`
}

// Impressao termica DIRETA (ESC/POS RAW) na Epson: sem pagina do Chromium
// nem formulario do driver do Windows. Era isso que deixava um palmo de
// papel branco no TOPO (pageSize custom ignorado -> papel padrao do driver).
// Aqui o primeiro byte util ja e o cabecalho e o corte e imediato no fim.
function escPosText(text) {
  return Buffer.from(String(text || '')
    .replace(/º/g, 'o').replace(/ª/g, 'a').replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'"), 'latin1')
}
function wrapLine(text, width) {
  const words = String(text || '').split(/\s+/).filter(Boolean)
  const lines = []
  let line = ''
  for (const word of words) {
    if (word.length > width) {
      if (line) lines.push(line)
      for (let i = 0; i < word.length; i += width) lines.push(word.slice(i, i + width))
      line = ''
    } else if (!line || line.length + 1 + word.length <= width) {
      line = line ? `${line} ${word}` : word
    } else { lines.push(line); line = word }
  }
  if (line || !lines.length) lines.push(line)
  return lines
}
function generateNfceDanfeEscPos(authorizedXml, options = {}) {
  const data = applyDisplayItems(parseNfceXml(authorizedXml), options)
  if (!data.accessKey || !data.qrCodeUrl) {
    throw new Error('XML autorizado sem chave ou QR Code para gerar o DANFE NFC-e.')
  }
  const W = 48 // Font A, papel 80mm na TM-T20X
  const parts = []
  const raw = (...bytes) => parts.push(Buffer.from(bytes))
  const line = (text = '') => parts.push(escPosText(`${text}\n`))
  const center = text => wrapLine(text, W).forEach(l =>
    line(' '.repeat(Math.max(0, Math.floor((W - l.length) / 2))) + l))
  const row = (left, right) => {
    const r = String(right || '')
    const l = String(left || '').slice(0, Math.max(0, W - r.length - 1))
    line(l + ' '.repeat(Math.max(1, W - l.length - r.length)) + r)
  }
  const sep = () => line('-'.repeat(W))
  raw(0x1b, 0x40) // ESC @ inicializa, sem avanco de papel
  raw(0x1b, 0x74, 16) // ESC t 16: WPC1252 (acentos)
  raw(0x1b, 0x61, 1) // centro
  raw(0x1b, 0x45, 1, 0x1d, 0x21, 0x11) // negrito + altura/largura dupla
  wrapLine(data.issuerName.toUpperCase(), 24).forEach(l => line(l))
  raw(0x1d, 0x21, 0x00, 0x1b, 0x45, 0)
  if (data.issuerLegalName &&
      data.issuerLegalName.toLowerCase() !== data.issuerName.toLowerCase()) {
    center(data.issuerLegalName)
  }
  center(`CNPJ ${formatCnpj(data.issuerCnpj)}${data.issuerIe ? `  IE ${data.issuerIe}` : ''}`)
  if (data.issuerAddress) center(data.issuerAddress)
  raw(0x1b, 0x45, 1); center(`NFC-e n. ${data.number}  Serie ${data.series}`); raw(0x1b, 0x45, 0)
  center('Documento Auxiliar da Nota Fiscal de')
  center('Consumidor Eletronica')
  if (data.environment === '2') {
    raw(0x1b, 0x45, 1)
    center('EMITIDA EM AMBIENTE DE HOMOLOGACAO')
    center('SEM VALOR FISCAL')
    raw(0x1b, 0x45, 0)
  }
  raw(0x1b, 0x61, 0)
  sep()
  const issued = formatDateParts(data.issuedAt)
  row(`Data: ${issued.date}`, `Hora: ${issued.time}`)
  wrapLine(data.consumer || data.consumerDoc
    ? `Consumidor: ${data.consumer || data.consumerDoc}`
    : 'Consumidor nao identificado', W).forEach(l => line(l))
  sep()
  line('# DESCRICAO')
  line('   QTD x VL. UNIT          VL. TOTAL')
  data.items.forEach((item, index) => {
    wrapLine(`${index + 1} ${item.name}${item.unit ? ` (${item.unit})` : ''}`, W)
      .forEach(l => line(l))
    row(`   ${quantity(item.quantity)} x ${money(item.unitPrice)}`, money(item.total))
  })
  sep()
  if (Number(data.discount) > 0) {
    row('Total dos produtos', money(data.productsTotal))
    row('Desconto', `- ${money(data.discount)}`)
  }
  raw(0x1b, 0x45, 1, 0x1d, 0x21, 0x11)
  // largura dupla: 24 colunas
  const totalText = money(data.total)
  line('TOTAL' + ' '.repeat(Math.max(1, 24 - 5 - totalText.length)) + totalText)
  raw(0x1d, 0x21, 0x00, 0x1b, 0x45, 0)
  for (const payment of data.payments) {
    line(`Forma de pagamento: ${payment.label}`)
    row('Valor pago:', money(payment.value))
  }
  if (Number(data.change) > 0) row('Troco:', money(data.change))
  if (Number(data.approxTaxes) > 0) row('Tributos aproximados:', money(data.approxTaxes))
  if (data.complementaryInfo) wrapLine(data.complementaryInfo, W).forEach(l => line(l))
  sep()
  raw(0x1b, 0x61, 1, 0x1b, 0x45, 1)
  center('OBRIGADO PELA SUA VISITA!')
  raw(0x1b, 0x45, 0)
  center('Consulte pela chave de acesso em:')
  center(data.urlChave || 'www.sefaz.ma.gov.br/nfce/consulta')
  center(data.accessKey.replace(/(\d{4})(?=\d)/g, '$1 '))
  if (data.protocol) {
    center(`Protocolo de autorizacao: ${data.protocol}`)
    center(`Data de autorizacao: ${formatDateTime(data.authorizedAt)}`)
  }
  // QR nativo da Epson: GS ( k modelo 2, modulo 5 (~42mm), correcao M.
  const qr = Buffer.from(data.qrCodeUrl, 'ascii')
  const storeLen = qr.length + 3
  raw(0x1d, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0) // modelo 2
  raw(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x43, 5) // tamanho do modulo
  raw(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31) // correcao M
  raw(0x1d, 0x28, 0x6b, storeLen & 0xff, (storeLen >> 8) & 0xff, 0x31, 0x50, 0x30)
  parts.push(qr)
  raw(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30) // imprime QR
  center(data.environment === '2'
    ? 'NFC-e emitida em homologacao - sem valor fiscal'
    : 'Consulte a NFC-e pelo QR Code')
  raw(0x1b, 0x64, 2) // avanca so o necessario p/ guilhotina
  raw(0x1d, 0x56, 0x42, 0) // corte parcial imediato
  return Buffer.concat(parts)
}

module.exports = {
  generateNfceDanfePdf,
  generateNfceDanfeHtml,
  generateNfceDanfeEscPos,
  parseNfceXml,
  drawQrCodeVector,
  QR_SIZE_PT,
  QR_QUIET_MODULES,
  PAGE_W,
}
