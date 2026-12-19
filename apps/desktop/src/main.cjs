const { app, BrowserWindow, Tray, Menu, shell, nativeImage } = require('electron')
const crypto = require('node:crypto')
const path = require('node:path')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const { promisify } = require('node:util')
const { execFile } = require('node:child_process')
const fiscal = require('./fiscal.cjs')

let mainWindow = null
let tray = null
let bridgeServer = null
let bridgeReconnectTimer = null
const execFileAsync = promisify(execFile)
const bridgeToken = crypto.randomBytes(32).toString('hex')
const appOrigin = process.env.SUPERMARKET_URL
  ? new URL(process.env.SUPERMARKET_URL).origin
  : 'https://supermercado-sistema.vercel.app'
const allowedBridgeOrigins = new Set([
  'null',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  appOrigin,
])
let scalePort = null
let scaleBuffer = ''
let lastScaleWeight = null
let scaleStable = false
let scaleProcess = null
let fiscalProviderConfig = null
let fiscalStatus = 'blocked'
let fiscalNfeConnectionStatus = 'blocked'

function appResourcePath(relativePath) {
  return app.isPackaged
    ? path.join(process.resourcesPath, relativePath)
    : path.join(__dirname, '..', '..', relativePath)
}

function stopBridge() {
  if (bridgeServer) {
    bridgeServer.close()
    bridgeServer = null
  }
  if (bridgeReconnectTimer) clearTimeout(bridgeReconnectTimer)
}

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
  const printers = await listWindowsPrinters()
  const printer = printerName || printers.find(item =>
    /epson|tm-|t20|t88|tmt|receipt/i.test(`${item.name} ${item.driver}`)
  )?.name
  if (!printer) throw new Error('Nenhuma impressora Epson encontrada no Windows')
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'supermarket-print-'))
  try {
    const file = path.join(tempDir, 'recibo.txt')
    await fs.promises.writeFile(file, text, 'utf8')
    const escapedPrinter = printer.replaceAll("'", "''")
    const escapedFile = file.replaceAll("'", "''")
    const script = `Get-Content -LiteralPath '${escapedFile}' -Raw | Out-Printer -Name '${escapedPrinter}'`
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
    return printer
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true })
  }
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = ''
    request.on('data', chunk => {
      body += chunk
      if (body.length > 10 * 1024 * 1024) reject(new Error('Corpo muito grande'))
    })
    request.on('end', () => {
      if (!body) return resolve({})
      try { resolve(JSON.parse(body)) } catch (error) { reject(error) }
    })
    request.on('error', reject)
  })
}

function sendJson(response, status, payload) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Headers': 'Content-Type, X-Supermarket-Bridge-Token',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    Vary: 'Origin',
  }
  if (response.bridgeOrigin) headers['Access-Control-Allow-Origin'] = response.bridgeOrigin
  response.writeHead(status, headers)
  response.end(JSON.stringify(payload))
}

function startBridge() {
  if (bridgeServer) return
  bridgeServer = http.createServer(async (request, response) => {
    const origin = request.headers.origin
    const originAllowed = !origin || allowedBridgeOrigins.has(origin)
    if (!originAllowed) return sendJson(response, 403, { error: 'Origem não autorizada' })
    response.bridgeOrigin = origin
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        'Access-Control-Allow-Origin': origin || '',
        'Access-Control-Allow-Headers': 'Content-Type, X-Supermarket-Bridge-Token',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        Vary: 'Origin',
      })
      return response.end()
    }
    if (origin === 'null' && request.headers['x-supermarket-bridge-token'] !== bridgeToken) {
      return sendJson(response, 403, { error: 'Cliente Electron não autenticado' })
    }
    const url = new URL(request.url || '/', 'http://127.0.0.1')
    if (request.method === 'GET' && url.pathname === '/health') {
      return sendJson(response, 200, {
        status: 'online',
        version: '1.0.0',
        printer: process.platform === 'win32' ? 'detectable' : 'unsupported_platform',
        scale: 'not_detected',
      })
    }
    if (request.method === 'GET' && url.pathname === '/printers') {
      try { return sendJson(response, 200, { printers: await listWindowsPrinters() }) }
      catch (error) { return sendJson(response, 500, { error: error.message }) }
    }
    if (request.method === 'GET' && url.pathname === '/scale/status') {
      if (!scalePort) {
        return sendJson(response, 200, { connected: false, port: null, stable: false, weight: null })
      }
      return sendJson(response, 200, {
        connected: scalePort.isOpen,
        port: scalePort.path || null,
        stable: scaleStable,
        weight: lastScaleWeight,
      })
    }
    if (request.method === 'GET' && url.pathname === '/scale/ports') {
      try {
        if (process.platform !== 'win32') {
          return sendJson(response, 200, { ports: [] })
        }
        const script = '[System.IO.Ports.SerialPort]::GetPortNames() | ConvertTo-Json -Compress'
        const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
        if (!stdout.trim()) return sendJson(response, 200, { ports: [] })
        const parsed = JSON.parse(stdout)
        const names = Array.isArray(parsed) ? parsed : [parsed]
        return sendJson(response, 200, { ports: names.map(name => ({ path: name })) })
      } catch (error) {
        return sendJson(response, 501, { error: 'Não foi possível listar portas COM: ' + error.message })
      }
    }
    if (request.method === 'POST' && url.pathname === '/scale/connect') {
      try {
        const body = await readJson(request)
        if (!body.port) return sendJson(response, 400, { error: 'Porta COM obrigatória' })
        if (scaleProcess) scaleProcess.kill()
        scaleBuffer = ''
        scaleStable = false
        lastScaleWeight = null
        if (process.platform !== 'win32') {
          return sendJson(response, 501, { error: 'Balança disponível apenas no Windows' })
        }
        const baudRate = Number(body.baudRate || 9600)
        const script = [
          `$port = New-Object System.IO.Ports.SerialPort('${body.port.replaceAll("'", "''")}',${baudRate},'None',8,'One')`,
          '$port.ReadTimeout=1000',
          '$port.Open()',
          'while($port.IsOpen){ try { $line=$port.ReadLine(); Write-Output $line } catch { } }',
        ].join(';')
        const { spawn } = require('node:child_process')
        scaleProcess = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
        scaleProcess.stdout.on('data', chunk => {
          const line = chunk.toString('ascii')
          const match = line.match(/[-+]?\d+[.,]\d+/)
          if (!match) return
          const value = Number(match[0].replace(',', '.'))
          if (!Number.isFinite(value)) return
          lastScaleWeight = value >= 100 ? value / 1000 : value
          scaleStable = !/unstable|invalid|err/i.test(line)
        })
        scaleProcess.on('exit', () => {
          scaleProcess = null
          scalePort = null
          scaleStable = false
        })
        scalePort = { isOpen: true, path: body.port }
        return sendJson(response, 200, { connected: true, port: body.port })
      } catch (error) {
        return sendJson(response, 501, { error: error.message })
      }
    }
    if (request.method === 'POST' && url.pathname === '/printer/test') {
      try {
        const body = await readJson(request)
        const printer = await printWindowsText(body.printerName, 'SUPERMARKET\r\nTeste de impressao\r\n')
        return sendJson(response, 200, { success: true, printer })
      } catch (error) {
        return sendJson(response, 501, { success: false, error: error.message })
      }
    }
    if (request.method === 'POST' && url.pathname === '/printer/receipt') {
      try {
        const body = await readJson(request)
        const sale = body.sale || {}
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
        const printer = await printWindowsText(body.printerName, text)
        return sendJson(response, 200, { success: true, printer })
      } catch (error) {
        return sendJson(response, 501, { success: false, error: error.message })
      }
    }
    if (request.method === 'GET' && url.pathname === '/fiscal/status') {
      return sendJson(response, 200, {
        status: fiscalStatus,
        provider: 'not_configured',
        environment: 'homologacao',
        capabilities: {
          nfe: false,
          nfe_status_service: fiscalNfeConnectionStatus === 'status_service_responded',
          nfe_emission: false,
          nfe_blockers: [
            'O gerador NF-e instalado fixa CST 07 para PIS/COFINS e zera os totais de ICMS.',
            'O cadastro de produtos não modela todos os dados tributários por item para NF-e.',
            'O cadastro atual de clientes guarda apenas nome e telefone; dados fiscais do destinatário ainda não estão implementados.',
            'Consulta de status da SEFAZ não valida a autorização de um XML NF-e.',
            'O provider direciona MA ao SVRS por fallback; essa rota ainda precisa de conferência em fonte oficial atualizada.',
          ],
          nfce: fiscalStatus === 'homologation_ready',
          xml_generation: fiscalStatus === 'homologation_ready',
          digital_signature: fiscalStatus === 'homologation_ready',
          transmission: fiscalStatus === 'homologation_ready',
          authorization: fiscalStatus === 'homologation_ready',
          qr_code: fiscalStatus === 'homologation_ready',
          danfe: fiscalStatus === 'homologation_ready',
          cancellation: fiscalStatus === 'homologation_ready',
          contingency: false,
        },
      })
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfe/test-connection') {
      try {
        const body = await readJson(request)
        const requestValidation = fiscal.validateNfeConnectionRequest(body)
        if (!requestValidation.valid) {
          fiscalNfeConnectionStatus = 'blocked'
          return sendJson(response, 400, {
            success: false,
            status: 'blocked',
            error: requestValidation.error,
            ...(requestValidation.missing ? { missing: requestValidation.missing } : {}),
          })
        }
        const { cnpj, crt, serie, numeroNf } = requestValidation
        const certificate = fiscal.validateCertificate(body.certificadoBase64, body.certificadoSenha)
        if (!certificate.valid || !certificate.hasCnpj) {
          fiscalNfeConnectionStatus = 'blocked'
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'Informe um certificado A1 válido que contenha o CNPJ do emitente.',
            details: certificate.errors,
          })
        }
        if (certificate.cnpj && certificate.cnpj.replace(/\D/g, '') !== cnpj) {
          fiscalNfeConnectionStatus = 'blocked'
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'O CNPJ do certificado não corresponde ao CNPJ do emitente.',
          })
        }
        const config = {
          model: 'nfe',
          environment: 'homologacao',
          cnpj,
          inscricaoEstadual: String(body.inscricaoEstadual || ''),
          razaoSocial: String(body.razaoSocial),
          uf: String(body.uf),
          municipio: String(body.municipio),
          codigoMunicipio: String(body.codigoMunicipio),
          cep: String(body.cep).replace(/\D/g, ''),
          logradouro: String(body.logradouro),
          numero: String(body.numero),
          bairro: String(body.bairro),
          complemento: body.complemento ? String(body.complemento) : undefined,
          crt,
          certificadoBase64: String(body.certificadoBase64),
          certificadoSenha: String(body.certificadoSenha),
          serie,
          numeroNf,
        }
        const provider = fiscal.createFiscalProvider(config)
        const result = await provider.testConnection({ config })
        if (!result.ok) {
          fiscalNfeConnectionStatus = 'blocked'
          return sendJson(response, 502, {
            success: false,
            status: 'connection_failed',
            error: result.message,
            emissionEnabled: false,
          })
        }
        fiscalNfeConnectionStatus = 'status_service_responded'
        return sendJson(response, 200, {
          success: true,
          status: 'status_service_responded',
          message: result.message,
          environment: 'homologacao',
          emissionEnabled: false,
        })
      } catch (error) {
        fiscalNfeConnectionStatus = 'blocked'
        console.error('[Fiscal NF-e connection]', error)
        return sendJson(response, 502, {
          success: false,
          status: 'connection_failed',
          error: error instanceof Error ? error.message : 'Falha ao testar conexão NF-e.',
          emissionEnabled: false,
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfe/distribute') {
      try {
        const body = await readJson(request)
        const requestValidation = fiscal.validateNfeDistributionRequest(body)
        if (!requestValidation.valid) {
          return sendJson(response, 400, {
            success: false,
            status: 'blocked',
            error: requestValidation.error,
          })
        }
        const certificate = fiscal.validateCertificate(body.certificadoBase64, body.certificadoSenha)
        if (!certificate.valid || !certificate.hasCnpj) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'Informe um certificado A1 válido que contenha o CNPJ do emitente.',
            details: certificate.errors,
          })
        }
        if (certificate.cnpj && certificate.cnpj.replace(/\D/g, '') !== requestValidation.cnpj) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'O CNPJ do certificado não corresponde ao CNPJ do emitente.',
          })
        }

        const provider = fiscal.createNfeDistributionProvider()
        const result = await provider.consultarDFe({
          config: {
            model: 'nfe-distribuicao',
            cnpj: requestValidation.cnpj,
            uf: requestValidation.uf,
            environment: requestValidation.environment,
            certificadoBase64: String(body.certificadoBase64),
            certificadoSenha: String(body.certificadoSenha),
          },
          ultNSU: requestValidation.ultNSU,
          filtros: { modelo: '55' },
        })
        return sendJson(response, 200, {
          success: true,
          environment: requestValidation.environment,
          ...result,
        })
      } catch (error) {
        console.error('[Fiscal DF-e distribution]', error)
        return sendJson(response, 502, {
          success: false,
          status: 'distribution_failed',
          error: error instanceof Error ? error.message : 'Falha ao consultar documentos na SEFAZ.',
        })
      }
    }
    if (request.method === 'POST' && (
      url.pathname === '/fiscal/nfe/authorize' ||
      url.pathname === '/fiscal/nfe/emit'
    )) {
      return sendJson(response, 501, {
        success: false,
        status: 'blocked',
        model: '55',
        error: 'Emissão de NF-e 55 bloqueada: o gerador fiscal atual produz tributação incompleta. Nenhuma nota foi transmitida.',
      })
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfce/authorize') {
      try {
        const body = await readJson(request)
        const required = ['cnpj', 'certificadoBase64', 'certificadoSenha', 'cscId', 'cscToken']
        const missing = required.filter(field => !body[field])
        if (missing.length) {
          return sendJson(response, 501, {
            success: false,
            status: 'blocked',
            error: 'Dados fiscais incompletos',
            missing,
          })
        }
        const validation = fiscal.validateCertificate(body.certificadoBase64, body.certificadoSenha)
        if (!validation.valid) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'Certificado A1 inválido',
            details: validation.errors,
          })
        }
        const config = {
          model: 'nfce',
          environment: 'homologacao',
          cnpj: String(body.cnpj).replace(/\D/g, ''),
          inscricaoEstadual: body.inscricaoEstadual || '',
          razaoSocial: body.razaoSocial,
          uf: body.uf,
          municipio: body.municipio,
          codigoMunicipio: body.codigoMunicipio,
          cep: body.cep || '',
          logradouro: body.logradouro || '',
          numero: body.numero || '',
          bairro: body.bairro || '',
          complemento: body.complemento,
          crt: body.crt || '1',
          certificadoBase64: body.certificadoBase64,
          certificadoSenha: body.certificadoSenha,
          serie: String(body.serie || '1'),
          numeroNf: Number(body.numeroNf || 1),
          cscId: body.cscId,
          cscToken: body.cscToken,
        }
        const provider = fiscal.createFiscalProvider(config)
        const test = await provider.testConnection({ config })
        if (!test.ok) {
          return sendJson(response, 502, {
            success: false,
            status: 'rejected',
            error: test.message,
          })
        }
        fiscalProviderConfig = config
        fiscalStatus = 'homologation_ready'
        return sendJson(response, 200, {
          success: true,
          status: 'homologation_ready',
          message: test.message,
        })
      } catch (error) {
        return sendJson(response, 400, { success: false, error: error.message })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfce/cancel') {
      try {
        if (!fiscalProviderConfig) {
          return sendJson(response, 409, { success: false, error: 'NFC-e não configurada' })
        }
        const body = await readJson(request)
        if (!body.chaveAcesso || !body.protocolo || !body.justificativa) {
          return sendJson(response, 400, { success: false, error: 'Chave, protocolo e justificativa são obrigatórios' })
        }
        if (body.justificativa.trim().length < 15 || body.justificativa.trim().length > 255) {
          return sendJson(response, 400, { success: false, error: 'Justificativa deve ter entre 15 e 255 caracteres' })
        }
        const provider = fiscal.createFiscalProvider(fiscalProviderConfig)
        const result = await provider.cancel({
          chaveAcesso: body.chaveAcesso,
          protocolo: body.protocolo,
          justificativa: body.justificativa.trim(),
          config: fiscalProviderConfig,
        })
        return sendJson(response, result.success ? 200 : 502, result)
      } catch (error) {
        return sendJson(response, 400, { success: false, error: error.message })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfce/emit') {
      try {
        if (!fiscalProviderConfig) {
          return sendJson(response, 409, {
            success: false,
            status: 'blocked',
            error: 'Configure e teste a NFC-e em homologação antes de emitir',
          })
        }
        const body = await readJson(request)
        if (!body.sale || !Array.isArray(body.sale.items) || !body.sale.items.length) {
          return sendJson(response, 400, { success: false, error: 'Venda sem itens' })
        }
        for (const item of body.sale.items) {
          if (!item.ncm || !item.cfop || !item.cst) {
            return sendJson(response, 400, {
              success: false,
              error: `Dados fiscais incompletos no produto: ${item.name || item.productId || 'sem nome'}`,
            })
          }
        }
        const provider = fiscal.createFiscalProvider(fiscalProviderConfig)
        const result = await provider.emit({
          referenceId: body.sale.id,
          config: fiscalProviderConfig,
          totalAmount: Number(body.sale.total),
          discountAmount: Number(body.sale.discount || 0),
          items: body.sale.items.map(item => ({
            codigo: item.productId,
            descricao: item.name,
            ncm: item.ncm,
            cfop: item.cfop,
            cst: item.cst,
            unidade: item.unit || 'UN',
            quantidade: Number(item.quantity),
            valorUnitario: Number(item.unitPrice),
            valorTotal: Number(item.total),
          })),
          payments: body.sale.payments || [{ method: 'pix', amount: Number(body.sale.total) }],
        })
        return sendJson(response, result.success ? 200 : 502, result)
      } catch (error) {
        return sendJson(response, 400, { success: false, error: error.message })
      }
    }
    return sendJson(response, 404, { error: 'Endpoint não encontrado' })
  })
  bridgeServer.on('error', error => {
    console.error('[Local Bridge]', error)
    bridgeServer = null
    if (!app.isQuitting) {
      bridgeReconnectTimer = setTimeout(startBridge, 5000)
    }
  })
  bridgeServer.listen(8847, '127.0.0.1', () => {
    console.log('Local Bridge iniciado em http://127.0.0.1:8847')
  })
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: 'SuperMarket',
    backgroundColor: '#f5f7f6',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: [`--supermarket-bridge-token=${bridgeToken}`],
    },
  })

  const webIndex = appResourcePath('web/index.html')
  mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error('[SuperMarket] Falha ao carregar interface:', code, description, url)
  })
  if (app.isPackaged && fs.existsSync(webIndex)) {
    mainWindow.loadFile(webIndex)
  } else {
    mainWindow.loadURL(process.env.SUPERMARKET_URL || 'https://supermercado-sistema.vercel.app')
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.on('close', event => {
    if (!app.isQuitting) {
      event.preventDefault()
      mainWindow.hide()
    }
  })
}

function createTray() {
  if (tray) return
  const trayIcon = nativeImage.createFromDataURL(
    'data:image/svg+xml;base64,' + Buffer.from(`
      <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
        <rect width="64" height="64" rx="14" fill="#087c52"/>
        <path d="M18 24h30l-4 20H22z" fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>
        <circle cx="25" cy="49" r="3" fill="#fff"/>
        <circle cx="40" cy="49" r="3" fill="#fff"/>
        <path d="M14 20h8M22 16v8" stroke="#fff" stroke-width="4" stroke-linecap="round"/>
      </svg>
    `).toString('base64')
  )
  tray = new Tray(trayIcon)
  const menu = Menu.buildFromTemplate([
    { label: 'Abrir SuperMarket', click: () => mainWindow?.show() },
    { label: 'Reiniciar Local Bridge', click: startBridge },
    { type: 'separator' },
    {
      label: 'Sair',
      click: () => {
        app.isQuitting = true
        stopBridge()
        app.quit()
      },
    },
  ])
  tray.setToolTip('SuperMarket')
  tray.setContextMenu(menu)
  tray.on('double-click', () => mainWindow?.show())
}

app.on('ready', () => {
  if (process.platform === 'win32') {
    app.setLoginItemSettings({
      openAtLogin: true,
      openAsHidden: true,
      path: process.execPath,
      args: ['--hidden'],
    })
  }
  startBridge()
  createWindow()
  createTray()
})

app.on('activate', () => {
  if (mainWindow) mainWindow.show()
  else createWindow()
})

app.on('before-quit', () => {
  app.isQuitting = true
  stopBridge()
})
