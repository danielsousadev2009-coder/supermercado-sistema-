const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  shell,
  nativeImage,
  safeStorage,
  dialog,
  ipcMain,
} = require('electron')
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
let activeCertificateSetupWindow = null
let activeBridgePort = 8847
const bridgePorts = [8847, 8848, 8849]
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
let fiscalStatus = 'blocked'
let fiscalNfeConnectionStatus = 'blocked'

const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })
}

function appResourcePath(relativePath) {
  return app.isPackaged
    ? path.join(process.resourcesPath, relativePath)
    : path.join(__dirname, '..', '..', relativePath)
}

function localNfeCertificatePath() {
  return path.join(app.getPath('userData'), 'fiscal', 'nfe-a1.enc')
}

function ensureSecureCertificateStorage() {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('O armazenamento criptografado do sistema não está disponível neste computador.')
  }
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') {
    throw new Error('Configure o chaveiro do sistema (GNOME Keyring ou KWallet) para salvar o A1 com segurança.')
  }
}

async function loadLocalNfeCertificate() {
  ensureSecureCertificateStorage()
  let encrypted
  try {
    encrypted = await fs.promises.readFile(localNfeCertificatePath())
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  let parsed
  try {
    parsed = JSON.parse(safeStorage.decryptString(encrypted))
  } catch {
    throw new Error('O certificado local não pôde ser descriptografado pelo armazenamento seguro do sistema. Reconfigure o A1 neste computador.')
  }
  if (parsed.version !== 1 || typeof parsed.certificateBase64 !== 'string' ||
      typeof parsed.password !== 'string' || typeof parsed.cnpj !== 'string') {
    throw new Error('A configuração local do certificado NF-e está inválida.')
  }
  return parsed
}

async function saveLocalNfeCertificate({ certificateBase64, password, cnpj }) {
  ensureSecureCertificateStorage()
  if (typeof certificateBase64 !== 'string' || certificateBase64.length > 3 * 1024 * 1024) {
    throw new Error('O certificado A1 é inválido ou excede 2 MB.')
  }
  if (typeof password !== 'string' || !password) throw new Error('Informe a senha do certificado A1.')
  const certificate = fiscal.validateCertificate(certificateBase64, password)
  if (!certificate.valid || !certificate.hasCnpj || !certificate.hasClientAuth) {
    const reasons = [...(certificate.errors || [])]
    if (!certificate.hasClientAuth) reasons.push('O certificado não permite autenticação TLS de cliente exigida pela SEFAZ.')
    throw new Error(reasons.join(' ') || 'Certificado A1 inválido para NF-e.')
  }
  const certificateCnpj = String(certificate.cnpj || '').replace(/\D/g, '')
  const normalizedCnpj = String(cnpj || '').replace(/\D/g, '')
  if (!/^\d{14}$/.test(normalizedCnpj)) {
    throw new Error('Informe o CNPJ válido do emitente cadastrado.')
  }
  if (!/^\d{14}$/.test(certificateCnpj) || certificateCnpj !== normalizedCnpj) {
    throw new Error('O CNPJ do certificado não corresponde ao emitente.')
  }
  const certificateMetadata = {
    valid: certificate.valid,
    subject: certificate.subject,
    issuer: certificate.issuer,
    cnpj: certificateCnpj,
    validFrom: certificate.validFrom?.toISOString() || null,
    expiresAt: certificate.expiresAt?.toISOString() || null,
    isIcpBrasil: certificate.isIcpBrasil,
    hasClientAuth: certificate.hasClientAuth,
    warnings: certificate.warnings || [],
  }
  const target = localNfeCertificatePath()
  const directory = path.dirname(target)
  await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 })
  const temporary = `${target}.${crypto.randomBytes(8).toString('hex')}.tmp`
  const encrypted = safeStorage.encryptString(JSON.stringify({
    version: 1,
    certificateBase64,
    password,
    cnpj: normalizedCnpj,
  }))
  try {
    await fs.promises.writeFile(temporary, encrypted, { mode: 0o600, flag: 'wx' })
    await fs.promises.rename(temporary, target)
  } finally {
    await fs.promises.rm(temporary, { force: true })
  }
  return certificateMetadata
}

function requestNfeCertificatePassword(certificateBase64, cnpj, fileName) {
  return new Promise((resolve, reject) => {
    if (activeCertificateSetupWindow) {
      reject(new Error('A configuração de certificado já está aberta.'))
      return
    }

    const parentWindow = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined
    const setupWindow = new BrowserWindow({
      width: 460,
      height: 330,
      minWidth: 460,
      maxWidth: 460,
      minHeight: 330,
      maxHeight: 330,
      title: `Certificado A1 — ${fileName}`,
      parent: parentWindow,
      modal: Boolean(parentWindow),
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        preload: path.join(__dirname, 'nfe-certificate-preload.cjs'),
      },
    })
    activeCertificateSetupWindow = setupWindow
    let finished = false

    const finish = result => {
      if (finished) return
      finished = true
      ipcMain.removeListener('nfe-certificate:submit', handleSubmit)
      ipcMain.removeListener('nfe-certificate:cancel', handleCancel)
      if (activeCertificateSetupWindow === setupWindow) activeCertificateSetupWindow = null
      if (!setupWindow.isDestroyed()) setupWindow.close()
      resolve(result)
    }

    const handleSubmit = async (event, password) => {
      if (event.sender !== setupWindow.webContents) return
      if (typeof password !== 'string' || !password || password.length > 512) {
        setupWindow.webContents.send('nfe-certificate:result', {
          success: false,
          error: 'Informe uma senha válida de até 512 caracteres.',
        })
        return
      }
      try {
        const certificateMetadata = await saveLocalNfeCertificate({
          certificateBase64,
          password,
          cnpj,
        })
        setupWindow.webContents.send('nfe-certificate:result', { success: true })
        finish(certificateMetadata)
      } catch (error) {
        setupWindow.webContents.send('nfe-certificate:result', {
          success: false,
          error: error instanceof Error ? error.message : 'Não foi possível validar o certificado local.',
        })
      }
    }

    const handleCancel = event => {
      if (event.sender === setupWindow.webContents) finish(null)
    }

    ipcMain.on('nfe-certificate:submit', handleSubmit)
    ipcMain.on('nfe-certificate:cancel', handleCancel)
    setupWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    setupWindow.webContents.on('will-navigate', event => event.preventDefault())
    setupWindow.once('ready-to-show', () => setupWindow.show())
    setupWindow.once('closed', () => finish(null))
    setupWindow.loadFile(path.join(__dirname, 'nfe-certificate-password.html'))
      .catch(error => {
        if (finished) return
        finished = true
        ipcMain.removeListener('nfe-certificate:submit', handleSubmit)
        ipcMain.removeListener('nfe-certificate:cancel', handleCancel)
        if (activeCertificateSetupWindow === setupWindow) activeCertificateSetupWindow = null
        if (!setupWindow.isDestroyed()) setupWindow.close()
        reject(error)
      })
  })
}

async function configureLocalNfeCertificate(cnpj) {
  ensureSecureCertificateStorage()
  const normalizedCnpj = String(cnpj || '').replace(/\D/g, '')
  if (!/^\d{14}$/.test(normalizedCnpj)) {
    throw new Error('Informe o CNPJ válido do emitente antes de configurar o A1.')
  }
  const parentWindow = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined
  const selection = await dialog.showOpenDialog(parentWindow, {
    title: 'Selecionar certificado A1 da empresa',
    properties: ['openFile'],
    filters: [{ name: 'Certificado A1', extensions: ['pfx', 'p12'] }],
  })
  if (selection.canceled || !selection.filePaths[0]) return null

  const certificatePath = selection.filePaths[0]
  const certificateStats = await fs.promises.stat(certificatePath)
  if (certificateStats.size > 2 * 1024 * 1024) {
    throw new Error('O certificado A1 excede o limite local de 2 MB.')
  }
  const certificateBase64 = (await fs.promises.readFile(certificatePath)).toString('base64')
  return requestNfeCertificatePassword(
    certificateBase64,
    normalizedCnpj,
    path.basename(certificatePath),
  )
}

async function storeAuthorizedNfeDocuments(result) {
  if (!/^\d{44}$/.test(String(result.accessKey || ''))) {
    throw new Error('A resposta autorizada não contém chave NF-e válida.')
  }
  const directory = path.join(app.getPath('userData'), 'fiscal-documents', 'nfe', result.accessKey)
  await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 })
  const documents = {
    signedXml: Buffer.from(result.signedXml, 'utf8'),
    authorizedXml: Buffer.from(result.authorizedXml, 'utf8'),
    danfe: Buffer.from(result.danfeBase64, 'base64'),
  }
  if (!documents.danfe.subarray(0, 4).equals(Buffer.from('%PDF'))) {
    throw new Error('O DANFE retornado não é um PDF válido.')
  }
  const fileNames = {
    signedXml: 'assinado.xml',
    authorizedXml: 'autorizado.xml',
    danfe: 'danfe.pdf',
  }
  const localDocuments = {}
  for (const [kind, contents] of Object.entries(documents)) {
    const target = path.join(directory, fileNames[kind])
    const temporary = `${target}.${crypto.randomBytes(8).toString('hex')}.tmp`
    try {
      await fs.promises.writeFile(temporary, contents, { mode: 0o600, flag: 'wx' })
      try {
        await fs.promises.copyFile(temporary, target, fs.constants.COPYFILE_EXCL)
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        const existing = await fs.promises.readFile(target)
        if (!existing.equals(contents)) throw new Error(`Já existe um arquivo fiscal diferente: ${target}`)
      }
      localDocuments[kind] = target
    } finally {
      await fs.promises.rm(temporary, { force: true })
    }
  }
  return localDocuments
}

async function storeNfeSignatureDiagnostic(result) {
  if (
    !result?.success ||
    result.status !== 'signed_diagnostic' ||
    result.transmitted !== false ||
    result.numberReserved !== false ||
    result.authorizationStateChanged !== false ||
    !result.signedXml ||
    !/^[a-f0-9]{64}$/i.test(String(result.sha256 || ''))
  ) {
    throw new Error('O resultado não é um diagnóstico local NF-e válido.')
  }

  const verified = await fiscal.verifyNfeSignatureDiagnostic({
    signedXml: result.signedXml,
    expectedSha256: result.sha256,
    expectedCnpj: result.cnpj,
    expectedEnvironment: 'homologacao',
    expectedSeries: result.series,
    expectedNumber: result.number,
    expectedCertificateSha256: result.certificateSha256,
  })
  if (!verified.valid) throw new Error(`O XML não passou na verificação antes de salvar: ${verified.error}`)

  const artifactId = crypto.randomUUID()
  const directory = path.join(app.getPath('userData'), 'fiscal-diagnostics', 'nfe')
  await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 })
  const xmlPath = path.join(directory, `${artifactId}.xml`)
  const manifestPath = path.join(directory, `${artifactId}.json`)
  const xmlTemporaryPath = `${xmlPath}.${crypto.randomBytes(8).toString('hex')}.tmp`
  const manifestTemporaryPath = `${manifestPath}.${crypto.randomBytes(8).toString('hex')}.tmp`
  const manifest = {
    version: 1,
    artifactId,
    type: 'nfe-signature-diagnostic',
    model: '55',
    environment: 'homologacao',
    accessKey: result.accessKey,
    series: result.series,
    number: result.number,
    numberReserved: false,
    transmitted: false,
    authorized: false,
    authorizationStateChanged: false,
    sha256: result.sha256,
    createdAt: new Date().toISOString(),
  }
  let xmlSaved = false
  try {
    await fs.promises.writeFile(xmlTemporaryPath, result.signedXml, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    })
    await fs.promises.rename(xmlTemporaryPath, xmlPath)
    xmlSaved = true
    await fs.promises.writeFile(manifestTemporaryPath, JSON.stringify(manifest, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    })
    await fs.promises.rename(manifestTemporaryPath, manifestPath)

    const savedXml = await fs.promises.readFile(xmlPath, 'utf8')
    const savedVerification = await fiscal.verifyNfeSignatureDiagnostic({
      signedXml: savedXml,
      expectedSha256: result.sha256,
      expectedCnpj: result.cnpj,
      expectedEnvironment: 'homologacao',
      expectedSeries: result.series,
      expectedNumber: result.number,
      expectedCertificateSha256: result.certificateSha256,
    })
    if (!savedVerification.valid) {
      throw new Error(`O XML salvo não passou na verificação de integridade: ${savedVerification.error}`)
    }
    return {
      artifactId,
      xmlPath,
      manifestPath,
      sha256: result.sha256,
    }
  } catch (error) {
    await Promise.all([
      fs.promises.rm(xmlTemporaryPath, { force: true }),
      fs.promises.rm(manifestTemporaryPath, { force: true }),
      ...(xmlSaved ? [
        fs.promises.rm(xmlPath, { force: true }),
        fs.promises.rm(manifestPath, { force: true }),
      ] : []),
    ])
    throw error
  }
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

function nfeConnectionFailureDiagnostic(errorCategory, sefazStatus = null, knownCertificateStatus = null) {
  const certificateStatus = knownCertificateStatus || (errorCategory === 'certificate'
    ? 'invalid'
    : ['network', 'tls', 'sefaz'].includes(errorCategory)
      ? 'valid'
      : 'not_checked')
  const tlsStatus = errorCategory === 'tls'
    ? 'failed'
    : errorCategory === 'sefaz'
      ? 'connected'
      : 'not_tested'
  const serviceStatus = errorCategory === 'sefaz' ? 'unavailable' : 'not_tested'
  return fiscal.buildNfeConnectionDiagnostic({
    certificateStatus,
    tlsStatus,
    serviceStatus,
    sefazStatus,
    errorCategory,
  })
}

function startBridge(portIndex = 0) {
  if (bridgeServer) return
  const server = http.createServer(async (request, response) => {
    const origin = request.headers.origin
    const originAllowed = !origin || allowedBridgeOrigins.has(origin)
    if (!originAllowed) return sendJson(response, 403, { error: 'Origem não autorizada' })
    response.bridgeOrigin = origin
    if (request.method === 'OPTIONS') {
      const preflightHeaders = {
        'Access-Control-Allow-Origin': origin || '',
        'Access-Control-Allow-Headers': 'Content-Type, X-Supermarket-Bridge-Token',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        Vary: 'Origin',
      }
      if (request.headers['access-control-request-private-network'] === 'true') {
        preflightHeaders['Access-Control-Allow-Private-Network'] = 'true'
      }
      response.writeHead(204, preflightHeaders)
      return response.end()
    }
    if (origin === 'null' && request.headers['x-supermarket-bridge-token'] !== bridgeToken) {
      return sendJson(response, 403, { error: 'Cliente Electron não autenticado' })
    }
    const url = new URL(request.url || '/', 'http://127.0.0.1')
    if (request.method === 'GET' && url.pathname === '/health') {
      return sendJson(response, 200, {
        status: 'online',
        bridge: 'supermarket-desktop',
        version: app.getVersion(),
        port: activeBridgePort,
        model: '55',
        environment: 'homologacao',
        productionEnabled: false,
        nfeStatusServiceTested: fiscalNfeConnectionStatus === 'status_service_responded',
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
        provider: '@brasil-fiscal/nfe',
        environment: 'homologacao',
        capabilities: {
          nfe: true,
          nfe_signature_diagnostic: true,
          nfe_status_service: fiscalNfeConnectionStatus === 'status_service_responded',
          nfe_emission: true,
          nfe_blockers: [],
          nfce: false,
          xml_generation: true,
          digital_signature: true,
          transmission: true,
          authorization: true,
          danfe: true,
          contingency: false,
        },
      })
    }
    if (request.method === 'GET' && url.pathname === '/fiscal/nfe/certificate/status') {
      try {
        const certificate = await loadLocalNfeCertificate()
        let certificateMetadata = null
        if (certificate) {
          const validation = fiscal.validateCertificate(
            certificate.certificateBase64,
            certificate.password,
          )
          const certificateCnpj = String(validation.cnpj || '').replace(/\D/g, '')
          const cnpjMatches = /^\d{14}$/.test(certificateCnpj) &&
            certificateCnpj === certificate.cnpj
          const warnings = [...(validation.warnings || [])]
          if (!cnpjMatches) warnings.push('O CNPJ do certificado não corresponde ao emitente salvo.')
          certificateMetadata = {
            valid: validation.valid && validation.hasCnpj && validation.hasClientAuth && cnpjMatches,
            subject: validation.subject,
            issuer: validation.issuer,
            cnpj: certificateCnpj,
            validFrom: validation.validFrom?.toISOString() || null,
            expiresAt: validation.expiresAt?.toISOString() || null,
            isIcpBrasil: validation.isIcpBrasil,
            hasClientAuth: validation.hasClientAuth,
            warnings,
            errors: validation.errors || [],
          }
        }
        return sendJson(response, 200, {
          configured: Boolean(certificate),
          certificate: certificateMetadata,
        })
      } catch (error) {
        return sendJson(response, 500, {
          configured: false,
          error: error instanceof Error ? error.message : 'Falha ao consultar certificado local.',
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfe/certificate') {
      return sendJson(response, 410, {
        success: false,
        error: 'Envio de arquivo ou senha pelo frontend foi desativado. Use a seleção nativa do aplicativo desktop.',
      })
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfe/certificate/configure') {
      try {
        const body = await readJson(request)
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.hasOwn(body, 'certificateBase64') ||
            Object.hasOwn(body, 'password') ||
            Object.hasOwn(body, 'certificatePassword')) {
          return sendJson(response, 400, {
            success: false,
            error: 'O frontend não pode enviar arquivo ou senha do certificado.',
          })
        }
        const certificate = await configureLocalNfeCertificate(body.cnpj)
        if (!certificate) {
          return sendJson(response, 200, {
            success: false,
            cancelled: true,
            error: 'Seleção de certificado cancelada.',
          })
        }
        return sendJson(response, 200, { success: true, configured: true, certificate })
      } catch (error) {
        return sendJson(response, 400, {
          success: false,
          error: error instanceof Error ? error.message : 'Não foi possível configurar o A1 localmente.',
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfe/certificate/clear') {
      try {
        await fs.promises.rm(localNfeCertificatePath(), { force: true })
        return sendJson(response, 200, { success: true, configured: false })
      } catch (error) {
        return sendJson(response, 500, {
          success: false,
          error: error instanceof Error ? error.message : 'Não foi possível remover o certificado local.',
        })
      }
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
            diagnostic: nfeConnectionFailureDiagnostic('configuration'),
          })
        }
        const localCertificate = await loadLocalNfeCertificate()
        if (!localCertificate) {
          fiscalNfeConnectionStatus = 'blocked'
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'Configure o certificado A1 criptografado neste aplicativo antes de testar.',
            diagnostic: fiscal.buildNfeConnectionDiagnostic({ certificateStatus: 'missing' }),
          })
        }
        const { cnpj } = requestValidation
        const certificate = fiscal.validateCertificate(localCertificate.certificateBase64, localCertificate.password)
        if (!certificate.valid || !certificate.hasCnpj || !certificate.hasClientAuth) {
          fiscalNfeConnectionStatus = 'blocked'
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'Informe um certificado A1 válido que contenha o CNPJ do emitente.',
            details: certificate.errors,
            diagnostic: fiscal.buildNfeConnectionDiagnostic({
              certificateStatus: 'invalid',
              errorCategory: 'certificate',
            }),
          })
        }
        const certificateCnpj = String(certificate.cnpj || '').replace(/\D/g, '')
        if (!/^\d{14}$/.test(certificateCnpj) || certificateCnpj !== cnpj) {
          fiscalNfeConnectionStatus = 'blocked'
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'O CNPJ do certificado não corresponde ao CNPJ do emitente.',
            diagnostic: fiscal.buildNfeConnectionDiagnostic({
              certificateStatus: 'invalid',
              errorCategory: 'certificate',
            }),
          })
        }
        let result
        try {
          result = await fiscal.testNfeHomologationConnection({
            certificadoBase64: localCertificate.certificateBase64,
            certificadoSenha: localCertificate.password,
          })
        } catch (error) {
          const errorCategory = fiscal.classifyNfeConnectionError(error)
          fiscalNfeConnectionStatus = 'blocked'
          return sendJson(response, 502, {
            success: false,
            status: 'connection_failed',
            error: error instanceof Error ? error.message : 'Falha ao consultar o serviço de status da SEFAZ.',
            errorCategory,
            emissionEnabled: false,
            diagnostic: nfeConnectionFailureDiagnostic(errorCategory, null, 'valid'),
          })
        }
        if (!result.success) {
          fiscalNfeConnectionStatus = 'blocked'
          return sendJson(response, 502, {
            success: false,
            status: 'connection_failed',
            error: result.message,
            sefazStatus: result.status,
            errorCategory: 'sefaz_status',
            emissionEnabled: false,
            diagnostic: fiscal.buildNfeConnectionDiagnostic({
              certificateStatus: 'valid',
              tlsStatus: 'connected',
              serviceStatus: 'unavailable',
              sefazStatus: String(result.status || ''),
              errorCategory: 'sefaz_status',
            }),
          })
        }
        fiscalNfeConnectionStatus = 'status_service_responded'
        return sendJson(response, 200, {
          success: true,
          status: 'status_service_responded',
          message: result.message,
          sefazStatus: result.status,
          environment: 'homologacao',
          emissionEnabled: false,
          credentialStatus: 'not_verified',
          diagnostic: fiscal.buildNfeConnectionDiagnostic({
            certificateStatus: 'valid',
            tlsStatus: 'connected',
            serviceStatus: 'available',
            sefazStatus: String(result.status),
          }),
        })
      } catch (error) {
        fiscalNfeConnectionStatus = 'blocked'
        console.error('[Fiscal NF-e connection]', error)
        const errorCategory = fiscal.classifyNfeConnectionError(error)
        return sendJson(response, 502, {
          success: false,
          status: 'connection_failed',
          error: error instanceof Error ? error.message : 'Falha ao testar conexão NF-e.',
          errorCategory,
          emissionEnabled: false,
          diagnostic: nfeConnectionFailureDiagnostic(errorCategory),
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
        const localCertificate = await loadLocalNfeCertificate()
        if (!localCertificate) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'Configure o certificado A1 criptografado neste aplicativo antes de sincronizar.',
          })
        }
        const certificate = fiscal.validateCertificate(localCertificate.certificateBase64, localCertificate.password)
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
            certificadoBase64: localCertificate.certificateBase64,
            certificadoSenha: localCertificate.password,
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
    if (request.method === 'POST' && url.pathname === '/fiscal/nfe/signature-diagnostic') {
      let completedSteps = []
      try {
        const body = await readJson(request)
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            !body.configuration || typeof body.configuration !== 'object' ||
            Array.isArray(body.configuration)) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_diagnostic_request',
            error: 'O diagnóstico exige um objeto JSON com configuração.',
            transmitted: false,
            numberReserved: false,
            authorizationStateChanged: false,
          })
        }
        if (
          Object.hasOwn(body, 'documentId') ||
          Object.hasOwn(body, 'number') ||
          Object.hasOwn(body.configuration || {}, 'number') ||
          Object.hasOwn(body, 'certificateBase64') ||
          Object.hasOwn(body, 'certificatePassword') ||
          body.configuration?.environment !== 'homologacao'
        ) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_diagnostic_request',
            error: 'O diagnóstico exige homologação e não aceita documento reservado ou numeração fornecida.',
            transmitted: false,
            numberReserved: false,
            authorizationStateChanged: false,
          })
        }

        const diagnosticNumber = crypto.randomInt(1, 1_000_000_000)
        const diagnosticInput = {
          ...body,
          configuration: {
            ...body.configuration,
            environment: 'homologacao',
            number: diagnosticNumber,
          },
        }
        const built = fiscal.buildNfeHomologationPayload(diagnosticInput)
        if (!built.valid) {
          return sendJson(response, 400, {
            success: false,
            status: 'missing_tax_data',
            model: '55',
            missing: built.missing,
            error: 'Complete os campos fiscais indicados antes do diagnóstico local.',
            transmitted: false,
            numberReserved: false,
            authorizationStateChanged: false,
            steps: [{
              stage: 'Dados fiscais da venda',
              status: 'failed',
              message: built.missing.join(', '),
            }],
          })
        }
        const validation = fiscal.validateNfeHomologationRequest({
          environment: 'homologacao',
          crt: diagnosticInput.configuration.crt,
          nfe: built.nfe,
        })
        if (!validation.valid) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_nfe',
            model: '55',
            missing: validation.missing || [],
            error: validation.error,
            transmitted: false,
            numberReserved: false,
            authorizationStateChanged: false,
            steps: [{
              stage: 'Pré-validação NF-e 55',
              status: 'failed',
              message: validation.error,
            }],
          })
        }

        const localCertificate = await loadLocalNfeCertificate()
        if (!localCertificate) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'Configure o certificado A1 criptografado neste aplicativo antes do diagnóstico.',
            transmitted: false,
            numberReserved: false,
            authorizationStateChanged: false,
            steps: [{
              stage: 'Certificado A1 local',
              status: 'failed',
              message: 'Nenhum certificado A1 está configurado neste computador.',
            }],
          })
        }
        if (localCertificate.cnpj !== built.cnpj) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'O certificado A1 local não corresponde ao CNPJ emitente.',
            transmitted: false,
            numberReserved: false,
            authorizationStateChanged: false,
            steps: [{
              stage: 'Certificado A1 local',
              status: 'failed',
              message: 'CNPJ do A1 diferente do CNPJ do emitente.',
            }],
          })
        }

        const result = await fiscal.createNfeSignatureDiagnostic({
          nfe: validation.nfe,
          expectedCnpj: built.cnpj,
          environment: 'homologacao',
          certificateBase64: localCertificate.certificateBase64,
          certificatePassword: localCertificate.password,
        })
        completedSteps = result.steps || []
        if (!result.success) {
          return sendJson(response, 422, {
            ...result,
            transmitted: false,
            numberReserved: false,
            authorizationStateChanged: false,
          })
        }

        const localArtifact = await storeNfeSignatureDiagnostic(result)
        const { signedXml: _signedXml, certificateSha256: _certificateSha256, ...publicResult } = result
        return sendJson(response, 200, {
          ...publicResult,
          localArtifact,
          steps: [
            ...result.steps,
            {
              stage: 'Gravação e verificação local',
              status: 'passed',
              message: 'XML salvo localmente e relido com SHA-256 e assinatura válidos.',
            },
          ],
        })
      } catch (error) {
        console.error(
          '[Fiscal NF-e signature diagnostic]',
          error instanceof Error ? error.message : 'Falha inesperada.',
        )
        return sendJson(response, 500, {
          success: false,
          status: 'diagnostic_failed',
          error: error instanceof Error ? error.message : 'Falha no diagnóstico local do XML NF-e.',
          transmitted: false,
          numberReserved: false,
          authorizationStateChanged: false,
          steps: [
            ...completedSteps,
            {
              stage: 'Gravação e verificação local',
              status: 'failed',
              message: error instanceof Error ? error.message : 'Falha no diagnóstico local do XML NF-e.',
            },
          ],
        })
      }
    }
    if (request.method === 'POST' && (
      url.pathname === '/fiscal/nfe/authorize' ||
      url.pathname === '/fiscal/nfe/emit'
    )) {
      try {
        const body = await readJson(request)
        const documentId = String(body.documentId || '')
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(documentId)) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_request',
            error: 'Reserve um documento NF-e antes de transmitir.',
          })
        }
        const built = fiscal.buildNfeHomologationPayload(body)
        if (!built.valid) {
          return sendJson(response, 400, {
            success: false,
            status: 'missing_tax_data',
            model: '55',
            missing: built.missing,
            error: 'Complete os campos fiscais indicados; nenhuma NF-e foi transmitida.',
          })
        }
        const validation = fiscal.validateNfeHomologationRequest({
          environment: 'homologacao',
          crt: body.configuration?.crt,
          nfe: built.nfe,
        })
        if (!validation.valid) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_nfe',
            model: '55',
            ...(validation.missing ? { missing: validation.missing } : {}),
            error: validation.error,
          })
        }
        const localCertificate = await loadLocalNfeCertificate()
        if (!localCertificate) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'Configure o certificado A1 criptografado neste aplicativo antes de emitir.',
          })
        }
        if (localCertificate.cnpj !== built.cnpj) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'O certificado A1 local não corresponde ao CNPJ emitente.',
          })
        }
        const result = await fiscal.emitNfeHomologation({
          nfe: built.nfe,
          documentId,
          certificadoBase64: localCertificate.certificateBase64,
          certificadoSenha: localCertificate.password,
          cnpj: built.cnpj,
        })
        if (!result.success) {
          return sendJson(response, result.status === 'rejected' ? 422 : 502, result)
        }
        try {
          result.localDocuments = await storeAuthorizedNfeDocuments(result)
        } catch (storageError) {
          result.localStorageError = storageError instanceof Error
            ? storageError.message
            : 'Não foi possível salvar os documentos fiscais localmente.'
        }
        return sendJson(response, 200, result)
      } catch (error) {
        console.error('[Fiscal NF-e emission]', error instanceof Error ? error.message : 'Falha inesperada.')
        return sendJson(response, 400, {
          success: false,
          status: 'not_transmitted',
          model: '55',
          error: error instanceof Error ? error.message : 'Falha ao transmitir NF-e para a SEFAZ.',
          numberMayHaveBeenConsumed: false,
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfe/consult') {
      try {
        const body = await readJson(request)
        const documentId = String(body.documentId || '')
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(documentId)) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_request',
            error: 'Documento NF-e reservado inválido.',
          })
        }
        const accessKey = String(body.accessKey || '')
        if (!/^\d{44}$/.test(accessKey) || typeof body.signedXml !== 'string' || !body.signedXml) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_request',
            error: 'Informe a chave de acesso e o XML assinado da NF-e reservada.',
          })
        }
        const localCertificate = await loadLocalNfeCertificate()
        if (!localCertificate) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'Configure o certificado A1 criptografado neste aplicativo antes de consultar.',
          })
        }
        if (localCertificate.cnpj !== accessKey.slice(6, 20)) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_certificate',
            error: 'O certificado A1 local não corresponde ao CNPJ da chave informada.',
          })
        }
        const result = await fiscal.consultNfeHomologation({
          accessKey,
          signedXml: body.signedXml,
          documentId,
          certificadoBase64: localCertificate.certificateBase64,
          certificadoSenha: localCertificate.password,
        })
        if (result.success) {
          try {
            result.localDocuments = await storeAuthorizedNfeDocuments(result)
          } catch (storageError) {
            result.localStorageError = storageError instanceof Error
              ? storageError.message
              : 'Não foi possível salvar os documentos fiscais localmente.'
          }
        }
        return sendJson(response, 200, result)
      } catch (error) {
        console.error('[Fiscal NF-e consultation]', error instanceof Error ? error.message : 'Falha inesperada.')
        return sendJson(response, 502, {
          success: false,
          status: 'consultation_failed',
          error: error instanceof Error ? error.message : 'Falha ao consultar a situação da NF-e.',
        })
      }
    }
    if (url.pathname.startsWith('/fiscal/nfce/')) {
      return sendJson(response, 410, {
        success: false,
        status: 'unsupported_model',
        error: 'Este aplicativo atende somente NF-e modelo 55. NFC-e modelo 65 está desativada.',
      })
    }
    return sendJson(response, 404, { error: 'Endpoint não encontrado' })
  })
  bridgeServer = server
  server.on('error', error => {
    console.error('[Local Bridge]', error)
    if (bridgeServer === server) bridgeServer = null
    if (app.isQuitting || bridgeReconnectTimer) return
    const portConflict = error.code === 'EADDRINUSE'
    const nextPortIndex = portConflict && portIndex < bridgePorts.length - 1
      ? portIndex + 1
      : 0
    bridgeReconnectTimer = setTimeout(() => {
      bridgeReconnectTimer = null
      startBridge(nextPortIndex)
    }, portConflict && nextPortIndex !== 0 ? 100 : 5000)
  })
  server.listen(bridgePorts[portIndex], '127.0.0.1', () => {
    activeBridgePort = bridgePorts[portIndex]
    console.log(`Local Bridge iniciado em http://127.0.0.1:${activeBridgePort}`)
  })
}

function restartBridge() {
  if (bridgeReconnectTimer) {
    clearTimeout(bridgeReconnectTimer)
    bridgeReconnectTimer = null
  }
  const currentServer = bridgeServer
  if (!currentServer) {
    startBridge()
    return
  }
  bridgeServer = null
  try {
    currentServer.close(error => {
      if (error) console.error('[Local Bridge] Falha ao fechar antes do reinício:', error)
      startBridge()
    })
  } catch (error) {
    console.error('[Local Bridge] Falha ao reiniciar:', error)
    startBridge()
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    show: !process.argv.includes('--hidden'),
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
    { label: 'Reiniciar Local Bridge', click: restartBridge },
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
  if (!hasSingleInstanceLock) return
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
