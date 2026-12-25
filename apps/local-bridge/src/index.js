import express from 'express'
import cors from 'cors'
import os from 'node:os'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const app = express()
const port = Number(process.env.LOCAL_BRIDGE_PORT || 8847)
const allowedOrigin = process.env.LOCAL_BRIDGE_ALLOWED_ORIGIN || 'http://localhost:5173'

app.use(cors({
  origin(origin, callback) {
    if (!origin || origin === allowedOrigin || /^https:\/\/supermercado-sistema(?:-[^.]+)?\.vercel\.app$/.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      callback(null, true)
    } else {
      callback(new Error('Origem não autorizada'))
    }
  },
}))
app.use(express.json())

async function listWindowsPrinters() {
  if (process.platform !== 'win32') return []
  const script = `
    Get-CimInstance Win32_Printer |
      Select-Object Name,PortName,Default,DriverName |
      ConvertTo-Json -Compress
  `
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
  if (!stdout.trim()) return []
  const parsed = JSON.parse(stdout)
  return (Array.isArray(parsed) ? parsed : [parsed]).map(printer => ({
    name: printer.Name,
    port: printer.PortName,
    default: Boolean(printer.Default),
    driver: printer.DriverName,
  }))
}

async function printWindowsText(printerName, text) {
  if (process.platform !== 'win32') throw new Error('Impressão Epson disponível apenas no Windows')
  const printer = printerName
    ? printerName
    : (await listWindowsPrinters()).find(item =>
        /epson|tm-|t20|t88|tmt|receipt/i.test(`${item.name} ${item.driver}`)
      )?.name
  if (!printer) throw new Error('Nenhuma impressora Epson encontrada no Windows')
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'supermarket-print-'))
  const file = path.join(tempDir, 'recibo.txt')
  await fs.writeFile(file, text, 'utf8')
  const escapedPrinter = printer.replaceAll("'", "''")
  const escapedFile = file.replaceAll("'", "''")
  const script = `Get-Content -LiteralPath '${escapedFile}' -Raw | Out-Printer -Name '${escapedPrinter}'`
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
  await fs.rm(tempDir, { recursive: true, force: true })
  return printer
}

app.get('/health', (_req, res) => {
  const printers = process.platform === 'win32'
  res.json({
    status: 'online',
    bridge: 'legacy-peripherals',
    version: '0.1.1',
    fiscal: false,
    printer: printers ? 'detectable' : 'unsupported_platform',
    scale: 'not_detected',
  })
})

app.get('/printers', async (_req, res) => {
  try {
    const printers = await listWindowsPrinters()
    res.json({ printers })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

app.post('/printer/test', async (req, res) => {
  try {
    const printer = await printWindowsText(req.body?.printerName, [
      'SUPERMARKET',
      'Teste de impressao',
      new Date().toLocaleString('pt-BR'),
      '------------------------------------------------',
      '',
      '',
    ].join('\r\n'))
    res.json({ success: true, printer })
  } catch (error) {
    res.status(501).json({ success: false, error: error.message })
  }
})

app.post('/printer/receipt', async (req, res) => {
  try {
    const sale = req.body?.sale || {}
    const items = Array.isArray(sale.items) ? sale.items : []
    const text = typeof sale.receiptText === 'string' && sale.receiptText.trim()
      ? sale.receiptText
      : [
      'SUPERMARKET',
      'COMPROVANTE NAO FISCAL',
      sale.number ? `Venda: ${sale.number}` : 'Comprovante',
      new Date().toLocaleString('pt-BR'),
      '------------------------------------------------',
      ...items.map(item => `${item.quantity} x ${item.name} - ${item.total}`),
      '------------------------------------------------',
      `TOTAL: ${sale.total || 'R$ 0,00'}`,
      '',
      '',
    ].join('\r\n')
    const printer = await printWindowsText(req.body?.printerName, text)
    res.json({ success: true, printer })
  } catch (error) {
    res.status(501).json({ success: false, error: error.message })
  }
})

app.get('/fiscal/status', (_req, res) => {
  res.json({
    status: 'blocked',
    provider: 'not_configured',
    environment: 'homologacao',
    capabilities: {
      nfe: false,
      nfe_status_service: false,
      nfe_emission: false,
      nfe_blockers: [
        'O gerador NF-e instalado fixa CST 07 para PIS/COFINS e zera os totais de ICMS.',
        'O cadastro de produtos não modela todos os dados tributários por item para NF-e.',
        'O cadastro atual de clientes guarda apenas nome e telefone; dados fiscais do destinatário ainda não estão implementados.',
        'Consulta de status da SEFAZ não valida a autorização de um XML NF-e.',
        'O provider direciona MA ao SVRS por fallback; essa rota ainda precisa de conferência em fonte oficial atualizada.',
      ],
      nfce: false,
      xml_generation: false,
      digital_signature: false,
      transmission: false,
      authorization: false,
      qr_code: false,
      danfe: false,
      cancellation: false,
      contingency: false,
    },
  })
})

app.post('/fiscal/nfe/test-connection', (_req, res) => {
  res.status(501).json({
    success: false,
    status: 'blocked',
    error: 'O teste com certificado A1 requer o aplicativo SuperMarket Desktop.',
    emissionEnabled: false,
  })
})

app.post('/fiscal/nfe/authorize', (_req, res) => {
  res.status(501).json({
    success: false,
    status: 'blocked',
    model: '55',
    error: 'Emissão de NF-e 55 bloqueada: o gerador fiscal atual produz tributação incompleta. Nenhuma nota foi transmitida.',
  })
})

app.post('/fiscal/nfe/emit', (_req, res) => {
  res.status(501).json({
    success: false,
    status: 'blocked',
    model: '55',
    error: 'Emissão de NF-e 55 bloqueada: o gerador fiscal atual produz tributação incompleta. Nenhuma nota foi transmitida.',
  })
})

app.post('/fiscal/nfce/authorize', (_req, res) => {
  res.status(501).json({
    success: false,
    status: 'blocked',
    error: 'Emissão NFC-e requer o aplicativo SuperMarket Desktop (certificado A1 e CSC locais). Nenhuma nota foi transmitida.',
    missing: [
      'modelo de certificado A1 válido',
      'senha segura do certificado',
      'CSC',
      'identificador do CSC',
      'código municipal IBGE',
      'credenciais e homologação da SEFAZ',
    ],
  })
})

app.post('/equipment/test', (req, res) => {
  res.status(501).json({
    error: 'Equipamento não configurado',
    equipment: req.body?.equipment || null,
  })
})

app.listen(port, '127.0.0.1', () => {
  console.log(`Local Bridge em http://127.0.0.1:${port}`)
})
