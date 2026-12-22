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
const https = require('node:https')
const os = require('node:os')
const { promisify } = require('node:util')
const { execFile } = require('node:child_process')
const fiscal = require('./fiscal.cjs')
const { GerarCupomUseCase, NFeCore } = require('@brasil-fiscal/nfe')
const {
  createAdapter: createUninfeAdapter,
  buildUnsignedNfceXml,
  buildUnsignedNfeXml,
  validAccessKey,
} = require('./uninfe-adapter.cjs')
const {
  readDiagnosticHistory,
  saveDiagnosticReport,
  sanitizeReport,
} = require('./diagnostic-history.cjs')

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
const uninfeAdapter = createUninfeAdapter({
  userDataPath: app.getPath('userData'),
})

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

function localNfceCscPath() {
  return path.join(app.getPath('userData'), 'fiscal', 'nfce-csc.enc')
}

async function loadLocalNfceCscCredentials() {
  ensureSecureCertificateStorage()
  let encrypted
  try {
    encrypted = await fs.promises.readFile(localNfceCscPath())
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  try {
    const parsed = JSON.parse(safeStorage.decryptString(encrypted))
    if (parsed.version === 1 && typeof parsed.cscId === 'string' &&
        typeof parsed.csc === 'string') {
      return {
        homologacao: { cscId: parsed.cscId, csc: parsed.csc },
      }
    }
    if (parsed.version !== 2 || !parsed.credentials ||
        typeof parsed.credentials !== 'object' || Array.isArray(parsed.credentials)) {
      throw new Error('invalid')
    }
    const credentials = {}
    for (const environment of ['homologacao', 'producao']) {
      const credential = parsed.credentials[environment]
      if (credential === undefined) continue
      if (!credential || typeof credential.cscId !== 'string' ||
          typeof credential.csc !== 'string') throw new Error('invalid')
      credentials[environment] = credential
    }
    return credentials
  } catch {
    throw new Error('O CSC local não pôde ser descriptografado pelo armazenamento seguro do sistema.')
  }
}

async function loadLocalNfceCsc(environment = 'homologacao') {
  if (!['homologacao', 'producao'].includes(environment)) {
    throw new Error('Ambiente inválido para consultar o CSC local.')
  }
  const credentials = await loadLocalNfceCscCredentials()
  return credentials?.[environment] || null
}

async function saveLocalNfceCsc({ environment = 'homologacao', cscId, csc }) {
  ensureSecureCertificateStorage()
  if (!['homologacao', 'producao'].includes(environment)) {
    throw new Error('Ambiente inválido para salvar o CSC local.')
  }
  if (!/^\d+$/.test(String(cscId || '').trim())) {
    throw new Error('Informe o identificador CSC numérico.')
  }
  if (typeof csc !== 'string' || csc.trim().length < 8) {
    throw new Error('Informe o código CSC válido.')
  }
  const target = localNfceCscPath()
  await fs.promises.mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
  const temporary = `${target}.${crypto.randomBytes(8).toString('hex')}.tmp`
  const credentials = await loadLocalNfceCscCredentials() || {}
  credentials[environment] = { cscId: String(cscId).trim(), csc: csc.trim() }
  const encrypted = safeStorage.encryptString(JSON.stringify({ version: 2, credentials }))
  try {
    await fs.promises.writeFile(temporary, encrypted, { mode: 0o600, flag: 'wx' })
    await fs.promises.rename(temporary, target)
  } finally {
    await fs.promises.rm(temporary, { force: true })
  }
  return { cscId: String(cscId).trim(), environment }
}

async function clearLocalNfceCsc(environment = 'homologacao') {
  if (!['homologacao', 'producao'].includes(environment)) {
    throw new Error('Ambiente inválido para remover o CSC local.')
  }
  const credentials = await loadLocalNfceCscCredentials()
  if (!credentials) return
  delete credentials[environment]
  if (!Object.keys(credentials).length) {
    await fs.promises.rm(localNfceCscPath(), { force: true })
    return
  }
  const target = localNfceCscPath()
  const temporary = `${target}.${crypto.randomBytes(8).toString('hex')}.tmp`
  const encrypted = safeStorage.encryptString(JSON.stringify({ version: 2, credentials }))
  try {
    await fs.promises.writeFile(temporary, encrypted, { mode: 0o600, flag: 'wx' })
    await fs.promises.rename(temporary, target)
  } finally {
    await fs.promises.rm(temporary, { force: true })
  }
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
    throw new Error('A configuração local do certificado fiscal está inválida.')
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
    throw new Error(reasons.join(' ') || 'Certificado A1 inválido para uso fiscal.')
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

async function storeAuthorizedNfceDocuments(result) {
  if (!/^[A-Z0-9]{44}$/.test(String(result.accessKey || ''))) {
    throw new Error('A resposta autorizada não contém chave NFC-e válida.')
  }
  const directory = path.join(app.getPath('userData'), 'fiscal-documents', 'nfce', result.accessKey)
  await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 })
  if (!result.authorizationAttestation || typeof result.signedXml !== 'string') {
    throw new Error('A atestação ou o XML assinado NFC-e está ausente.')
  }
  const documents = {
    signedXml: Buffer.from(result.signedXml, 'utf8'),
    authorizedXml: Buffer.from(result.xmlAuthorized || '', 'utf8'),
    authorizationAttestation: Buffer.from(JSON.stringify(result.authorizationAttestation), 'utf8'),
  }
  if (result.danfceBase64) {
    documents.danfce = Buffer.from(result.danfceBase64, 'base64')
    if (!documents.danfce.subarray(0, 4).equals(Buffer.from('%PDF'))) {
      throw new Error('O DANFCE retornado não é um PDF válido.')
    }
  }
  const fileNames = {
    signedXml: 'assinado.xml',
    authorizedXml: 'autorizado.xml',
    authorizationAttestation: 'atestacao.json',
    danfce: 'danfce.pdf',
  }
  const localDocuments = {}
  for (const [kind, contents] of Object.entries(documents)) {
    if (!contents.length) throw new Error('A resposta autorizada não contém XML NFC-e.')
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

function diagnosticCheck(id, group, label, status, message, value) {
  return { id, group, label, status, message, ...(value ? { value } : {}) }
}

function testPublicSefazTls(endpoint) {
  return new Promise(resolve => {
    let completed = false
    const finish = result => {
      if (completed) return
      completed = true
      resolve(result)
    }
    const request = https.request(endpoint, {
      method: 'HEAD',
      rejectUnauthorized: true,
      timeout: 8000,
    }, response => {
      const authorized = response.socket.authorized === true
      const statusCode = Number(response.statusCode || 0)
      response.resume()
      finish({ authorized, statusCode })
    })
    request.on('timeout', () => request.destroy(new Error('TLS timeout')))
    request.on('error', error => finish({
      authorized: false,
      errorCode: typeof error.code === 'string' ? error.code : 'TLS_ERROR',
    }))
    request.end()
  })
}

async function runDesktopDiagnosticChecks(expectedCnpj) {
  const checks = []
  const isWindows = process.platform === 'win32'
  const electronVersion = process.versions.electron || ''
  let certificateMatchesIssuer = false

  checks.push(diagnosticCheck(
    'windows_os',
    'technical',
    'Windows da empresa',
    isWindows ? 'passed' : 'blocked',
    isWindows
      ? 'O diagnóstico está sendo executado no Windows.'
      : 'Execute esta verificação no computador Windows da empresa.',
    isWindows ? os.version() : process.platform,
  ))
  checks.push(diagnosticCheck(
    'electron_runtime',
    'technical',
    'Electron e Node.js',
    electronVersion ? 'passed' : 'failed',
    electronVersion
      ? 'Runtime desktop carregado.'
      : 'O aplicativo não identificou a versão do Electron.',
    electronVersion ? `Electron ${electronVersion}; Node ${process.versions.node}` : undefined,
  ))

  const requiredModules = [
    '@adatechnology/fiscal-provider',
    '@brasil-fiscal/nfe',
    'node-forge',
    'xmllint-wasm',
    'pdfkit',
  ]
  const missingModules = requiredModules.filter(moduleName => {
    try {
      require.resolve(moduleName)
      return false
    } catch {
      return true
    }
  })
  checks.push(diagnosticCheck(
    'fiscal_dependencies',
    'technical',
    'Dependências fiscais',
    missingModules.length ? 'failed' : 'passed',
    missingModules.length
      ? 'Uma ou mais dependências fiscais não estão instaladas.'
      : 'Dependências de assinatura, XML e DANFE encontradas.',
    missingModules.length ? `Ausentes: ${missingModules.join(', ')}` : `${requiredModules.length} módulos`,
  ))

  let secureStorageAvailable = false
  try {
    secureStorageAvailable = safeStorage.isEncryptionAvailable() &&
      !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  } catch {
    secureStorageAvailable = false
  }
  checks.push(diagnosticCheck(
    'secure_storage',
    'technical',
    'Armazenamento seguro local',
    secureStorageAvailable ? 'passed' : isWindows ? 'failed' : 'blocked',
    secureStorageAvailable
      ? 'O armazenamento criptografado do sistema está disponível.'
      : isWindows
        ? 'O Windows não disponibilizou o armazenamento criptografado para o A1.'
        : 'A proteção do A1 deve ser confirmada no Windows da empresa.',
  ))

  let localCertificate = null
  let certificateValidation = null
  if (!isWindows) {
    checks.push(diagnosticCheck(
      'local_certificate',
      'technical',
      'Certificado A1 local',
      'blocked',
      'O A1 será verificado somente no Windows da empresa; nenhum arquivo é procurado neste computador.',
    ))
    checks.push(diagnosticCheck(
      'certificate_private_key',
      'technical',
      'Assinatura local da chave privada',
      'blocked',
      'A chave privada só será testada localmente no Windows após configurar o A1.',
    ))
    checks.push(diagnosticCheck(
      'mtls_soap',
      'homologation',
      'mTLS e SOAP da SEFAZ-MA',
      'blocked',
      'Requer A1 válido configurado no Windows da empresa. Nenhuma NFC-e será transmitida.',
    ))
    checks.push(diagnosticCheck(
      'sefaz_status',
      'homologation',
      'Serviço de status da SEFAZ-MA',
      'blocked',
      'A consulta SOAP com certificado precisa ser executada no Windows da empresa.',
    ))
  } else {
    try {
      localCertificate = await loadLocalNfeCertificate()
      if (!localCertificate) {
        checks.push(diagnosticCheck(
          'local_certificate',
          'technical',
          'Certificado A1 local',
          'blocked',
          'Nenhum A1 está configurado neste computador.',
        ))
      } else {
        certificateValidation = fiscal.validateCertificate(
          localCertificate.certificateBase64,
          localCertificate.password,
        )
        const certificateCnpj = String(certificateValidation.cnpj || '').replace(/\D/g, '')
        const savedCnpj = String(localCertificate.cnpj || '').replace(/\D/g, '')
        const issuerCnpj = String(expectedCnpj || '').replace(/\D/g, '')
        const cnpjMatches = /^\d{14}$/.test(certificateCnpj) &&
          certificateCnpj === savedCnpj &&
          (!/^\d{14}$/.test(issuerCnpj) || certificateCnpj === issuerCnpj)
        certificateMatchesIssuer = cnpjMatches
        const certificateValid = certificateValidation.valid &&
          certificateValidation.hasCnpj &&
          certificateValidation.hasClientAuth &&
          cnpjMatches
        checks.push(diagnosticCheck(
          'local_certificate',
          'technical',
          'Certificado A1 local',
          certificateValid ? 'passed' : 'failed',
          certificateValid
            ? 'A1 descriptografado, dentro da validade, com chave privada e CNPJ correspondente.'
            : 'A1 inválido, expirado, sem autenticação TLS de cliente ou incompatível com o emitente.',
        ))
      }
    } catch {
      checks.push(diagnosticCheck(
        'local_certificate',
        'technical',
        'Certificado A1 local',
        'failed',
        'Não foi possível acessar o A1 criptografado neste computador. Reconfigure-o pela tela fiscal.',
      ))
    }

    if (certificateValidation) {
      const expiresAt = certificateValidation.expiresAt
      const daysRemaining = expiresAt instanceof Date && Number.isFinite(expiresAt.getTime())
        ? Math.floor((expiresAt.getTime() - Date.now()) / 86_400_000)
        : null
      checks.push(diagnosticCheck(
        'certificate_expiry',
        'technical',
        'Validade do certificado',
        daysRemaining === null || daysRemaining < 0
          ? 'failed'
          : daysRemaining <= 30
            ? 'warning'
            : 'passed',
        daysRemaining === null
          ? 'Não foi possível confirmar a data de vencimento do A1.'
          : daysRemaining < 0
            ? 'O A1 está vencido.'
            : daysRemaining <= 30
              ? 'O A1 vence em até 30 dias; providencie a renovação.'
              : 'O A1 está dentro da validade.',
        daysRemaining === null ? undefined : `${daysRemaining} dia(s) restantes`,
      ))
    } else {
      checks.push(diagnosticCheck(
        'certificate_expiry',
        'technical',
        'Validade do certificado',
        localCertificate ? 'failed' : 'blocked',
        localCertificate
          ? 'Não foi possível confirmar a validade do A1 local.'
          : 'A validade será verificada após configurar um A1 válido.',
      ))
    }

    if (localCertificate && certificateValidation?.valid && certificateMatchesIssuer) {
      const signing = fiscal.testLocalCertificateSignature({
        certificateBase64: localCertificate.certificateBase64,
        certificatePassword: localCertificate.password,
      })
      checks.push(diagnosticCheck(
        'certificate_private_key',
        'technical',
        'Assinatura local da chave privada',
        signing.success ? 'passed' : 'failed',
        signing.success
          ? 'A chave privada assinou e verificou um desafio local; nenhuma chave ou assinatura foi armazenada.'
          : 'Não foi possível assinar e verificar o desafio local com a chave privada.',
        signing.success ? signing.algorithm : undefined,
      ))
    } else {
      checks.push(diagnosticCheck(
        'certificate_private_key',
        'technical',
        'Assinatura local da chave privada',
        'blocked',
        'Configure um A1 válido para testar a chave privada localmente.',
      ))
    }

    if (localCertificate && certificateValidation?.valid && certificateMatchesIssuer) {
      try {
        const result = await uninfeAdapter.requestStatus({
          environment: 'homologacao',
          model: '65',
        })
        checks.push(diagnosticCheck(
          'mtls_soap',
          'homologation',
          'mTLS e SOAP da SEFAZ-MA',
          'passed',
          'A SEFAZ respondeu à consulta SOAP usando o certificado A1. Isso não comprova credenciamento.',
        ))
        checks.push(diagnosticCheck(
          'sefaz_status',
          'homologation',
          'Serviço de status da SEFAZ-MA',
          result.success ? 'passed' : 'warning',
          result.success
            ? 'O serviço de status NFC-e respondeu; isso não autoriza um documento.'
            : 'A consulta SOAP respondeu, mas o código não indica serviço disponível.',
          typeof result.status === 'string' ? `cStat ${result.status}` : undefined,
        ))
      } catch (error) {
        const errorCategory = fiscal.classifyNfeConnectionError(error)
        checks.push(diagnosticCheck(
          'mtls_soap',
          'homologation',
          'mTLS e SOAP da SEFAZ-MA',
          'failed',
          'A consulta SOAP autenticada não foi concluída. Consulte o relatório e valide rede, TLS e A1.',
          errorCategory,
        ))
        checks.push(diagnosticCheck(
          'sefaz_status',
          'homologation',
          'Serviço de status da SEFAZ-MA',
          'blocked',
          'Sem resposta SOAP válida não é possível determinar o status do serviço.',
        ))
      }
    } else {
      checks.push(diagnosticCheck(
        'mtls_soap',
        'homologation',
        'mTLS e SOAP da SEFAZ-MA',
        'blocked',
        'Requer A1 válido configurado no Windows da empresa. Nenhuma NFC-e será transmitida.',
      ))
      checks.push(diagnosticCheck(
        'sefaz_status',
        'homologation',
        'Serviço de status da SEFAZ-MA',
        'blocked',
        'A consulta SOAP com certificado precisa ser executada no Windows da empresa.',
      ))
    }
  }

  try {
    const schemaFiles = fiscal.getNfeSchemaFileNames()
    checks.push(diagnosticCheck(
      'local_schemas',
      'technical',
      'Schemas XML fiscais',
      schemaFiles.length ? 'passed' : 'failed',
      schemaFiles.length
        ? 'Schemas fiscais locais PL_010i carregados sem buscar dependências pela rede.'
        : 'Nenhum schema fiscal local foi encontrado.',
      `${schemaFiles.length} arquivo(s)`,
    ))
  } catch {
    checks.push(diagnosticCheck(
      'local_schemas',
      'technical',
      'Schemas XML fiscais',
      'failed',
      'Não foi possível carregar os schemas fiscais locais.',
    ))
  }

  const tlsResult = await testPublicSefazTls(fiscal.NFCE_MA_HOMOLOGATION_STATUS_ENDPOINT)
  checks.push(diagnosticCheck(
    'sefaz_tls_public',
    'homologation',
    'TLS público do endpoint SEFAZ-MA',
    tlsResult.authorized ? 'passed' : 'failed',
    tlsResult.authorized
      ? `Certificado TLS público validado; HTTP ${tlsResult.statusCode}. A resposta HTTP não confirma mTLS, disponibilidade SOAP ou credenciamento.`
      : 'Não foi possível validar o certificado TLS público do endpoint.',
    tlsResult.authorized
      ? `HTTP ${tlsResult.statusCode}`
      : tlsResult.errorCode,
  ))

  checks.push(diagnosticCheck(
    'fiscal_module',
    'technical',
    'Módulo fiscal UniNFe',
    typeof uninfeAdapter.submitXml === 'function' &&
      typeof uninfeAdapter.requestStatus === 'function'
      ? 'passed'
      : 'failed',
    typeof uninfeAdapter.submitXml === 'function' &&
      typeof uninfeAdapter.requestStatus === 'function'
      ? 'Adaptador UniNFe modelo 55/65 carregado; emissão não foi executada pelo diagnóstico.'
      : 'O módulo fiscal não carregou todas as funções esperadas.',
  ))

  if (isWindows) {
    try {
      const printers = await listWindowsPrinters()
      const thermalDetected = printers.some(printer =>
        /epson|tm-|t20|t88|tmt|receipt/i.test(`${printer.name} ${printer.driver}`)
      )
      checks.push(diagnosticCheck(
        'printer_detection',
        'technical',
        'Impressora térmica',
        thermalDetected ? 'passed' : 'warning',
        thermalDetected
          ? 'Foi detectado um nome de impressora/driver compatível com impressora térmica.'
          : printers.length
            ? 'Impressoras encontradas, mas nenhuma foi identificada como térmica; confirme e imprima o teste manualmente.'
            : 'Nenhuma impressora foi encontrada no Windows.',
        `${printers.length} impressora(s)`,
      ))
    } catch {
      checks.push(diagnosticCheck(
        'printer_detection',
        'technical',
        'Impressora térmica',
        'failed',
        'O Windows não permitiu consultar as impressoras instaladas.',
      ))
    }
  } else {
    checks.push(diagnosticCheck(
      'printer_detection',
      'technical',
      'Impressora térmica',
      'blocked',
      'A detecção e impressão devem ser testadas no Windows da empresa.',
    ))
  }

  checks.push(diagnosticCheck(
    'nfe_authorization',
    'homologation',
    'Autorização real NFC-e 65',
    'blocked',
    'Nenhuma NFC-e foi transmitida neste diagnóstico. A autorização exige uma emissão de homologação separada.',
  ))
  checks.push(diagnosticCheck(
    'accreditation',
    'accreditation',
    'Credenciamento NFC-e',
    'blocked',
    'O diagnóstico técnico não confirma credenciamento. Solicite confirmação formal à SEFAZ-MA ou ao contador.',
  ))
  checks.push(diagnosticCheck(
    'production',
    'production',
    'Emissão em produção',
    'blocked',
    'Produção permanece bloqueada e não pode ser habilitada pelo diagnóstico.',
  ))
  return checks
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

async function printWindowsPdf(printerName, base64Pdf) {
  if (process.platform !== 'win32') throw new Error('Impressão fiscal disponível apenas no Windows.')
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(String(base64Pdf || ''))) {
    throw new Error('PDF fiscal inválido.')
  }
  const pdf = Buffer.from(String(base64Pdf).replace(/\s/g, ''), 'base64')
  if (pdf.subarray(0, 4).toString() !== '%PDF') throw new Error('O documento fiscal não é um PDF válido.')
  const printers = await listWindowsPrinters()
  const printer = printerName ||
    printers.find(item => /epson|tm-|t20|t88|tmt|receipt/i.test(`${item.name} ${item.driver}`))?.name
  if (!printer) throw new Error('Nenhuma impressora foi selecionada.')
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'zenira-fiscal-print-'))
  const file = path.join(tempDir, 'documento-fiscal.pdf')
  try {
    await fs.promises.writeFile(file, pdf, { mode: 0o600, flag: 'wx' })
    const escapedPrinter = printer.replaceAll("'", "''")
    const escapedFile = file.replaceAll("'", "''")
    const script = [
      `$documento='${escapedFile}'`,
      `$impressora='${escapedPrinter}'`,
      `Start-Process -FilePath $documento -Verb PrintTo -ArgumentList $impressora -Wait`,
    ].join(';')
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 60_000,
    })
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

async function buildNfceReconciliationPayload(documentId, operation) {
  const certificate = await loadLocalNfeCertificate()
  if (!certificate) {
    throw new Error('O certificado local não está disponível para a atestação.')
  }
  const danfce = await new GerarCupomUseCase().execute(operation.authorizedXml)
  const qrCode = String(operation.authorizedXml)
    .match(/<qrCode>([\s\S]*?)<\/qrCode>/)?.[1]?.replaceAll('&amp;', '&') || null
  if (!qrCode) throw new Error('O XML autorizado não contém QR Code da NFC-e.')

  const signedXml = String(operation.authorizedXml).match(/<NFe\b[\s\S]*?<\/NFe>/)?.[0] ||
    String(operation.authorizedXml)
  const attestation = fiscal.createNfceAuthorizationAttestation({
    documentId,
    environment: operation.environment,
    accessKey: operation.accessKey,
    protocol: operation.protocol,
    sefazStatus: operation.sefazStatus,
    authorizedAt: operation.authorizedAt,
    signedXml,
    authorizedXml: operation.authorizedXml,
    danfce,
    certificateBase64: certificate.certificateBase64,
    password: certificate.password,
  })
  return {
    ...operation,
    success: true,
    danfceBase64: danfce.toString('base64'),
    authorizationAttestation: attestation,
    qrCode,
  }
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
    if (request.method === 'POST' &&
        ['/fiscal/nfce/emit', '/fiscal/nfce/prepare', '/fiscal/nfce/send',
          '/fiscal/nfce/recover', '/fiscal/nfce/reconcile'].includes(url.pathname) &&
        !origin) {
      return sendJson(response, 403, { success: false, error: 'Emissão fiscal exige origem autenticada do aplicativo.' })
    }
    if (request.method === 'GET' && url.pathname === '/diagnostics/history') {
      try {
        const reports = await readDiagnosticHistory(app.getPath('userData'))
        return sendJson(response, 200, { reports })
      } catch (error) {
        return sendJson(response, 500, {
          error: error instanceof Error ? error.message : 'Não foi possível ler o histórico local.',
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/diagnostics/run') {
      try {
        const body = await readJson(request)
        const expectedCnpj = String(body.expectedCnpj || '').replace(/\D/g, '')
        if (expectedCnpj && !/^\d{14}$/.test(expectedCnpj)) {
          return sendJson(response, 400, { error: 'O CNPJ do emitente informado para comparação é inválido.' })
        }
        const contextChecks = Array.isArray(body.contextChecks) ? body.contextChecks : []
        if (contextChecks.length > 12) {
          return sendJson(response, 400, { error: 'O contexto do diagnóstico contém verificações demais.' })
        }
        const startedAt = new Date().toISOString()
        const desktopChecks = await runDesktopDiagnosticChecks(expectedCnpj)
        const report = sanitizeReport({
          id: crypto.randomUUID(),
          startedAt,
          completedAt: new Date().toISOString(),
          platform: process.platform,
          platformVersion: os.version(),
          electronVersion: process.versions.electron || 'unknown',
          environment: 'homologacao',
          productionEnabled: false,
          nfeTransmitted: false,
          numberReserved: false,
          checks: [...contextChecks, ...desktopChecks],
        })
        const reports = await saveDiagnosticReport(app.getPath('userData'), report)
        return sendJson(response, 200, { success: true, report, reports })
      } catch (error) {
        return sendJson(response, 500, {
          success: false,
          error: error instanceof Error ? error.message : 'Não foi possível executar o diagnóstico local.',
        })
      }
    }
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
    if (request.method === 'POST' && url.pathname === '/printer/fiscal') {
      try {
        const body = await readJson(request)
        if (typeof body.pdfBase64 !== 'string') {
          return sendJson(response, 400, { success: false, error: 'PDF fiscal obrigatório.' })
        }
        const printer = await printWindowsPdf(body.printerName, body.pdfBase64)
        return sendJson(response, 200, { success: true, printer })
      } catch (error) {
        return sendJson(response, 501, { success: false, error: error.message })
      }
    }
    if (request.method === 'GET' && url.pathname === '/fiscal/status') {
      uninfeAdapter.status()
        .then(uninfeStatus => sendJson(response, 200, {
          status: fiscalStatus,
          provider: 'UniNFe Monitor',
          motor: 'uninfe',
          environment: 'homologacao',
          uninfe: uninfeStatus,
          capabilities: {
            nfce: true,
            nfce_emission: true,
            nfce_production_supported: true,
            nfce_production_default_state: 'blocked',
            nfce_production_blocker: 'A ativação exige autorização NFC-e de homologação verificada, CSC de produção local, perfis fiscais revisados e confirmação explícita do proprietário.',
            nfce_connection_test: true,
            nfce_cancellation: true,
            nfe_emission: true,
            nfe_connection_test: true,
            xml_generation: true,
            digital_signature: true,
            transmission: true,
            authorization: true,
            danfce: true,
            danfe: true,
            contingency: true,
          },
        }))
        .catch(error => sendJson(response, 500, {
          status: fiscalStatus,
          provider: 'UniNFe Monitor',
          motor: 'uninfe',
          error: error instanceof Error ? error.message : 'Não foi possível consultar o UniNFe.',
        }))
      return
    }
    const sharedCertificatePaths = new Set([
      '/fiscal/nfe/certificate/status',
      '/fiscal/nfe/certificate',
      '/fiscal/nfe/certificate/configure',
      '/fiscal/nfe/certificate/clear',
    ])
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
    if (request.method === 'GET' && url.pathname === '/fiscal/nfce/csc/status') {
      try {
        const environment = url.searchParams.get('environment') || 'homologacao'
        const csc = await loadLocalNfceCsc(environment)
        return sendJson(response, 200, {
          configured: Boolean(csc),
          cscId: csc?.cscId || null,
          environment,
        })
      } catch (error) {
        return sendJson(response, 500, {
          configured: false,
          error: error instanceof Error ? error.message : 'Falha ao consultar o CSC local.',
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfce/csc/configure') {
      try {
        const body = await readJson(request)
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          return sendJson(response, 400, { success: false, error: 'Dados do CSC inválidos.' })
        }
        const result = await saveLocalNfceCsc({
          environment: body.environment,
          cscId: body.cscId,
          csc: body.csc,
        })
        return sendJson(response, 200, { success: true, configured: true, ...result })
      } catch (error) {
        return sendJson(response, 400, {
          success: false,
          error: error instanceof Error ? error.message : 'Não foi possível salvar o CSC localmente.',
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfce/csc/clear') {
      try {
        const body = await readJson(request)
        await clearLocalNfceCsc(body?.environment || 'homologacao')
        return sendJson(response, 200, { success: true, configured: false })
      } catch (error) {
        return sendJson(response, 500, {
          success: false,
          error: error instanceof Error ? error.message : 'Não foi possível remover o CSC local.',
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfce/test-connection') {
      try {
        const body = await readJson(request)
        const result = await uninfeAdapter.requestStatus({
          environment: body?.configuration?.environment || 'homologacao',
          model: '65',
        })
        return sendJson(response, result.success ? 200 : 502, result)
      } catch (error) {
        return sendJson(response, 400, {
          success: false,
          status: 'connection_failed',
          error: error instanceof Error ? error.message : 'Não foi possível testar a conexão NFC-e.',
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfce/send') {
      try {
        const body = await readJson(request)
        const operation = await uninfeAdapter.sendPrepared(body?.documentId)
        return sendJson(response, 202, {
          success: true,
          status: 'queued',
          message: 'NFC-e enviada ao UniNFe e aguardando o retorno fiscal.',
          accessKey: operation.accessKey,
          documentId: operation.documentId,
        })
      } catch (error) {
        return sendJson(response, 400, {
          success: false,
          status: 'send_failed',
          error: error instanceof Error ? error.message : 'Não foi possível enviar a NFC-e preparada.',
        })
      }
    }
    if (request.method === 'POST' &&
        ['/fiscal/nfce/emit', '/fiscal/nfce/prepare'].includes(url.pathname)) {
      try {
        const body = await readJson(request)
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(body.documentId || ''))) {
          return sendJson(response, 400, {
            success: false,
            status: 'invalid_request',
            error: 'Reserve um documento NFC-e antes de transmitir.',
          })
        }
        if (body.configuration?.environment === 'producao') {
          return sendJson(response, 423, {
            success: false,
            status: 'production_blocked',
            error: 'A emissão em produção permanece bloqueada até o aplicativo validar diretamente a reserva fiscal no Supabase.',
          })
        }
        const certificate = await loadLocalNfeCertificate()
        if (!certificate) {
          return sendJson(response, 400, {
            success: false,
            status: 'missing_certificate',
            error: 'Configure o certificado A1 neste computador antes de emitir.',
          })
        }
        const csc = await loadLocalNfceCsc(body.configuration?.environment)
        if (!csc) {
          return sendJson(response, 400, {
            success: false,
            status: 'missing_csc',
            error: 'Configure o CSC e o ID Token antes de emitir NFC-e.',
          })
        }
        const certificatePath = path.join(app.getPath('temp'), `zenira-a1-${crypto.randomUUID()}.pfx`)
        await fs.promises.writeFile(certificatePath, Buffer.from(certificate.certificateBase64, 'base64'), {
          mode: 0o600,
          flag: 'wx',
        })
        try {
          await uninfeAdapter.prepare({
            environment: body.configuration.environment,
            cnpj: body.issuer.cnpj,
            uf: body.issuer.uf,
            cscId: csc.cscId,
            csc: csc.csc,
            certificatePath,
            certificatePassword: certificate.password,
          })
        } finally {
          await fs.promises.rm(certificatePath, { force: true })
        }
        const prepared = buildUnsignedNfceXml(body)
        const operation = await uninfeAdapter.prepareXml({
          documentId: body.documentId,
          model: '65',
          xml: prepared.xml,
          environment: body.configuration.environment,
          series: prepared.series,
          number: prepared.number,
          cnpj: prepared.cnpj,
        })
        if (url.pathname === '/fiscal/nfce/prepare') {
          return sendJson(response, 200, {
            success: true,
            status: 'prepared',
            accessKey: operation.accessKey,
            documentId: operation.documentId,
          })
        }
        const result = await uninfeAdapter.sendPrepared(body.documentId)
        return sendJson(response, 202, {
          success: true,
          status: 'queued',
          message: 'NFC-e enviada ao UniNFe e aguardando o retorno fiscal.',
          accessKey: result.accessKey,
          documentId: result.documentId,
          unsignedXml: prepared.xml,
        })
      } catch (error) {
        const transmissionUnknown = error?.transmissionUnknown === true
        return sendJson(response, transmissionUnknown ? 502 : 400, {
          success: false,
          status: transmissionUnknown ? 'transmission_unknown' : 'not_transmitted',
          numberMayHaveBeenConsumed: transmissionUnknown,
          error: error instanceof Error ? error.message : 'Não foi possível emitir NFC-e.',
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfce/cancel') {
      try {
        const body = await readJson(request)
        if (body?.environment === 'producao') {
          return sendJson(response, 423, {
            success: false,
            status: 'production_blocked',
            error: 'O cancelamento em produção permanece bloqueado até a persistência verificável do evento fiscal.',
          })
        }
        const result = await uninfeAdapter.cancel({
          documentId: body.documentId,
          accessKey: body.accessKey,
          protocol: body.protocol,
          justification: body.justification,
          model: '65',
          environment: body.environment || 'homologacao',
          cnpj: body.cnpj,
        })
        return sendJson(response, result.success ? 200 : 422, result)
      } catch (error) {
        return sendJson(response, 400, {
          success: false,
          status: 'cancellation_failed',
          error: error instanceof Error ? error.message : 'Não foi possível cancelar a NFC-e.',
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/uninfe/prepare') {
      try {
        const body = await readJson(request)
        const certificate = await loadLocalNfeCertificate()
        if (!certificate) {
          return sendJson(response, 400, { success: false, error: 'Configure o certificado A1 antes de preparar o UniNFe.' })
        }
        const csc = await loadLocalNfceCsc(body.environment || 'homologacao')
        const certificatePath = path.join(app.getPath('temp'), `zenira-a1-${crypto.randomUUID()}.pfx`)
        await fs.promises.writeFile(certificatePath, Buffer.from(certificate.certificateBase64, 'base64'), {
          mode: 0o600,
          flag: 'wx',
        })
        try {
          await uninfeAdapter.prepare({
            environment: body.environment || 'homologacao',
            cnpj: body.cnpj,
            uf: body.uf || 'MA',
            cscId: csc?.cscId || '',
            csc: csc?.csc || '',
            certificatePath,
            certificatePassword: certificate.password,
          })
        } finally {
          await fs.promises.rm(certificatePath, { force: true })
        }
        const status = await uninfeAdapter.status()
        return sendJson(response, 200, { success: true, configured: true, uninfe: status })
      } catch (error) {
        return sendJson(response, 400, {
          success: false,
          error: error instanceof Error ? error.message : 'Não foi possível preparar o UniNFe.',
        })
      }
    }
    if (request.method === 'GET' && url.pathname === '/uninfe/status') {
      try {
        return sendJson(response, 200, await uninfeAdapter.status())
      } catch (error) {
        return sendJson(response, 500, { error: error.message })
      }
    }
    if (request.method === 'GET' && url.pathname === '/uninfe/operations') {
      try {
        return sendJson(response, 200, { operations: await uninfeAdapter.listOperations() })
      } catch (error) {
        return sendJson(response, 500, { error: error.message })
      }
    }
    if (request.method === 'POST' && url.pathname === '/uninfe/reconcile') {
      try {
        const body = await readJson(request)
        const operation = await uninfeAdapter.reconcile(body.documentId)
        return sendJson(response, 200, operation || { success: false, status: 'not_found' })
      } catch (error) {
        return sendJson(response, 400, { success: false, error: error.message })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfce/reconcile') {
      try {
        const body = await readJson(request)
        const operation = await uninfeAdapter.reconcile(body.documentId)
        if (!operation?.success) {
          return sendJson(response, operation ? 202 : 404, operation || { success: false, status: 'not_found' })
        }
        return sendJson(response, 200, await buildNfceReconciliationPayload(body.documentId, operation))
      } catch (error) {
        return sendJson(response, 400, { success: false, status: 'reconciliation_failed', error: error.message })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfce/recover') {
      try {
        const body = await readJson(request)
        const operation = await uninfeAdapter.reconcile(body.documentId)
        if (!operation) {
          return sendJson(response, 409, {
            success: false,
            status: 'unknown',
            error: 'A operação NFC-e não foi encontrada neste computador. Não retransmita sem localizar a chave.',
          })
        }
        if (operation.success) {
          return sendJson(response, 200, await buildNfceReconciliationPayload(body.documentId, operation))
        }
        if (operation.status === 'rejected' || operation.status === 'not_transmitted') {
          return sendJson(response, 200, operation)
        }
        const accessKey = operation.accessKey || body.accessKey
        if (!validAccessKey(accessKey, '65')) {
          return sendJson(response, 409, {
            success: false,
            status: 'unknown',
            error: 'A chave da tentativa NFC-e não está disponível neste computador. Não retransmita.',
          })
        }
        const situation = await uninfeAdapter.requestSituation({
          documentId: body.documentId,
          accessKey,
          model: '65',
          environment: 'homologacao',
        })
        return sendJson(response, 202, situation)
      } catch (error) {
        return sendJson(response, 400, {
          success: false,
          status: 'recovery_failed',
          error: error instanceof Error ? error.message : 'Não foi possível consultar a NFC-e pendente.',
        })
      }
    }
    if (request.method === 'POST' && url.pathname === '/uninfe/situation') {
      try {
        const body = await readJson(request)
        const operation = await uninfeAdapter.requestSituation({
          documentId: body.documentId,
          accessKey: body.accessKey,
          model: body.model,
        })
        return sendJson(response, 200, operation || { success: false, status: 'not_found' })
      } catch (error) {
        return sendJson(response, 400, { success: false, error: error.message })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfe/test-status') {
      try {
        const body = await readJson(request)
        const result = await uninfeAdapter.requestStatus({
          environment: 'homologacao',
          model: '55',
        })
        return sendJson(response, result.success ? 200 : 502, result)
      } catch (error) {
        return sendJson(response, 400, { success: false, error: error.message })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfe/emit') {
      try {
        const body = await readJson(request)
        if (!body?.documentId) {
          return sendJson(response, 400, { success: false, status: 'invalid_request', error: 'Reserve uma NF-e antes de transmitir.' })
        }
        const certificate = await loadLocalNfeCertificate()
        if (!certificate) {
          return sendJson(response, 400, { success: false, status: 'missing_certificate', error: 'Configure o certificado A1 antes de emitir NF-e.' })
        }
        const certificatePath = path.join(app.getPath('temp'), `zenira-a1-${crypto.randomUUID()}.pfx`)
        await fs.promises.writeFile(certificatePath, Buffer.from(certificate.certificateBase64, 'base64'), {
          mode: 0o600,
          flag: 'wx',
        })
        try {
          await uninfeAdapter.prepare({
            environment: 'homologacao',
            cnpj: body.issuer.cnpj,
            uf: body.issuer.uf,
            certificatePath,
            certificatePassword: certificate.password,
          })
        } finally {
          await fs.promises.rm(certificatePath, { force: true })
        }
        const prepared = buildUnsignedNfeXml(body)
        const result = await uninfeAdapter.submitXml({
          documentId: body.documentId,
          model: '55',
          nfe: prepared.nfe,
          environment: 'homologacao',
          series: prepared.series,
          number: prepared.number,
          cnpj: prepared.cnpj,
        })
        return sendJson(response, 202, {
          success: true,
          status: 'queued',
          message: 'NF-e enviada ao UniNFe e aguardando o retorno fiscal.',
          accessKey: result.accessKey,
          documentId: result.documentId,
          unsignedXml: prepared.xml,
        })
      } catch (error) {
        return sendJson(response, 400, { success: false, status: 'not_transmitted', error: error.message })
      }
    }
    if (request.method === 'POST' && url.pathname === '/fiscal/nfe/reconcile') {
      try {
        const body = await readJson(request)
        const operation = await uninfeAdapter.reconcile(body.documentId)
        if (!operation?.success) {
          return sendJson(response, operation ? 202 : 404, operation || { success: false, status: 'not_found' })
        }
        const certificate = await loadLocalNfeCertificate()
        if (!certificate) {
          return sendJson(response, 400, { success: false, status: 'missing_certificate', error: 'O certificado local não está disponível para gerar o DANFE.' })
        }
        const provider = NFeCore.create({
          pfx: Buffer.from(certificate.certificateBase64, 'base64'),
          senha: certificate.password,
          certificate: fiscal.createForgeNfeCertificateProvider(
            certificate.certificateBase64,
            certificate.password,
          ),
          ambiente: 'homologacao',
          uf: 'MA',
          sincrono: true,
        })
        const danfe = await provider.danfe(operation.authorizedXml)
        operation.danfeBase64 = danfe.toString('base64')
        return sendJson(response, 200, { success: true, ...operation })
      } catch (error) {
        return sendJson(response, 400, { success: false, status: 'reconciliation_failed', error: error.message })
      }
    }
    if (url.pathname.startsWith('/fiscal/nfce/')) {
      return sendJson(response, 410, {
        success: false,
        status: 'unsupported_model',
        error: 'Operação NFC-e não reconhecida.',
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
