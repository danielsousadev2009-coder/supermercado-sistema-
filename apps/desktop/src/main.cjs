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
const https = require('node:https')
const os = require('node:os')
const { promisify } = require('node:util')
const { execFile } = require('node:child_process')
const fiscal = require('./fiscal.cjs')
const { sefazCaBundle } = require('./sefaz-ca.cjs')
const { createBridgeServer, startBridgeWithFallback } = require('./bridge-server.cjs')
const { BRIDGE_ROUTES } = require('./bridge-routes.cjs')
const cscStore = require('./nfce-csc-store.cjs')
const {
  readDiagnosticHistory,
  saveDiagnosticReport,
  sanitizeReport,
} = require('./diagnostic-history.cjs')

let mainWindow = null
let tray = null
let activeCertificateSetupWindow = null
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
// Estado mutável compartilhado com o servidor do bridge (por referência).
const bridgeState = {
  activeBridgePort: 8847,
  fiscalStatus: 'blocked',
  scale: { port: null, buffer: '', weight: null, stable: false, process: null },
}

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

async function readLocalNfceCscStore() {
  ensureSecureCertificateStorage()
  let encrypted
  try {
    encrypted = await fs.promises.readFile(localNfceCscPath())
  } catch (error) {
    if (error.code === 'ENOENT') return cscStore.parseCscStore(null)
    throw error
  }
  try {
    return cscStore.parseCscStore(JSON.parse(safeStorage.decryptString(encrypted)))
  } catch {
    throw new Error('O CSC local não pôde ser descriptografado pelo armazenamento seguro do sistema.')
  }
}

async function writeLocalNfceCscStore(store) {
  ensureSecureCertificateStorage()
  const target = localNfceCscPath()
  if (cscStore.cscStoreIsEmpty(store)) {
    await fs.promises.rm(target, { force: true })
    return
  }
  await fs.promises.mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
  const temporary = `${target}.${crypto.randomBytes(8).toString('hex')}.tmp`
  const encrypted = safeStorage.encryptString(JSON.stringify(store))
  try {
    await fs.promises.writeFile(temporary, encrypted, { mode: 0o600, flag: 'wx' })
    await fs.promises.rename(temporary, target)
  } finally {
    await fs.promises.rm(temporary, { force: true })
  }
}

// CSC do ambiente pedido; legado (formato antigo, sem ambiente) volta com
// sharedLegacy=true para a tela avisar e pedir a conferencia/salvamento.
async function loadLocalNfceCsc(environment) {
  const store = await readLocalNfceCscStore()
  return cscStore.getCscForEnvironment(store, environment)
}

async function saveLocalNfceCsc({ cscId, csc, environment }) {
  const store = await readLocalNfceCscStore()
  const updated = cscStore.setCscForEnvironment(store, environment, { cscId, csc })
  await writeLocalNfceCscStore(updated)
  const saved = cscStore.getCscForEnvironment(updated, environment)
  return { cscId: saved.cscId, environment, sharedLegacy: false }
}

async function clearLocalNfceCsc(environment) {
  const store = await readLocalNfceCscStore()
  const updated = cscStore.clearCscForEnvironment(store, environment)
  await writeLocalNfceCscStore(updated)
  return { environment }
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

async function storeAuthorizedFiscalDocuments(result, documentType = 'nfe') {
  if (!/^\d{44}$/.test(String(result.accessKey || ''))) {
    throw new Error('A resposta autorizada não contém chave fiscal válida.')
  }
  const directory = path.join(
    app.getPath('userData'), 'fiscal-documents', documentType, result.accessKey,
  )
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

function storeAuthorizedNfeDocuments(result) {
  return storeAuthorizedFiscalDocuments(result, 'nfe')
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
      ca: sefazCaBundle(),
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

async function runDesktopDiagnosticChecks(expectedCnpj, options = {}) {
  const diagnosticEnvironment = options.environment === 'producao' ? 'producao' : 'homologacao'
  const selectedPrinterName = typeof options.printerName === 'string'
    ? options.printerName.trim() : ''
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
      'mTLS e SOAP da SEFAZ',
      'blocked',
      'Requer A1 válido configurado no Windows da empresa. Nenhuma NF-e será transmitida.',
    ))
    checks.push(diagnosticCheck(
      'sefaz_status',
      'homologation',
      'Serviço de status da SEFAZ',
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
        const result = await fiscal.testNfeHomologationConnection({
          certificadoBase64: localCertificate.certificateBase64,
          certificadoSenha: localCertificate.password,
        })
        checks.push(diagnosticCheck(
          'mtls_soap',
          'homologation',
          'mTLS e SOAP da SEFAZ',
          'passed',
          'A SEFAZ respondeu à consulta SOAP usando o certificado A1. Isso não comprova credenciamento.',
        ))
        checks.push(diagnosticCheck(
          'sefaz_status',
          'homologation',
          'Serviço de status da SEFAZ',
          result.success ? 'passed' : 'warning',
          result.success
            ? 'O serviço de status retornou serviço disponível; isso não autoriza uma NF-e.'
            : 'A consulta SOAP respondeu, mas o código não indica serviço disponível.',
          typeof result.status === 'string' ? `cStat ${result.status}` : undefined,
        ))
      } catch (error) {
        const errorCategory = fiscal.classifyNfeConnectionError(error)
        checks.push(diagnosticCheck(
          'mtls_soap',
          'homologation',
          'mTLS e SOAP da SEFAZ',
          'failed',
          'A consulta SOAP autenticada não foi concluída. Consulte o relatório e valide rede, TLS e A1.',
          errorCategory,
        ))
        checks.push(diagnosticCheck(
          'sefaz_status',
          'homologation',
          'Serviço de status da SEFAZ',
          'blocked',
          'Sem resposta SOAP válida não é possível determinar o status do serviço.',
        ))
      }
    } else {
      checks.push(diagnosticCheck(
        'mtls_soap',
        'homologation',
        'mTLS e SOAP da SEFAZ',
        'blocked',
        'Requer A1 válido configurado no Windows da empresa. Nenhuma NF-e será transmitida.',
      ))
      checks.push(diagnosticCheck(
        'sefaz_status',
        'homologation',
        'Serviço de status da SEFAZ',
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
      'Schemas XML NF-e',
      schemaFiles.length ? 'passed' : 'failed',
      schemaFiles.length
        ? 'Schemas locais PL_010i carregados sem buscar dependências pela rede.'
        : 'Nenhum schema NF-e local foi encontrado.',
      `${schemaFiles.length} arquivo(s)`,
    ))
  } catch {
    checks.push(diagnosticCheck(
      'local_schemas',
      'technical',
      'Schemas XML NF-e',
      'failed',
      'Não foi possível carregar os schemas XML locais.',
    ))
  }

  const tlsResult = await testPublicSefazTls(fiscal.NFE_MA_HOMOLOGATION_STATUS_ENDPOINT)
  checks.push(diagnosticCheck(
    'sefaz_tls_public',
    'homologation',
    'TLS público do endpoint SEFAZ',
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
    'Módulo fiscal',
    typeof fiscal.testNfeHomologationConnection === 'function' &&
      typeof fiscal.emitNfeHomologation === 'function'
      ? 'passed'
      : 'failed',
    typeof fiscal.testNfeHomologationConnection === 'function' &&
      typeof fiscal.emitNfeHomologation === 'function'
      ? 'Módulo NF-e carregado; emissão não foi executada pelo diagnóstico.'
      : 'O módulo fiscal não carregou todas as funções esperadas.',
  ))

  if (isWindows) {
    try {
      const printers = await listWindowsPrinters()
      const thermalDetected = printers.some(printer =>
        /epson|tm-|t20|t88|tmt|receipt/i.test(`${printer.name} ${printer.driver}`)
      )
      const selectedFound = selectedPrinterName
        ? printers.some(printer => printer.name === selectedPrinterName)
        : null
      checks.push(diagnosticCheck(
        'printer_detection',
        'technical',
        'Impressora térmica',
        selectedFound === true ? 'passed'
          : selectedFound === false ? 'warning'
            : thermalDetected ? 'passed' : 'warning',
        selectedFound === true
          ? `Impressora selecionada encontrada no Windows: ${selectedPrinterName}.`
          : selectedFound === false
            ? `A impressora selecionada ("${selectedPrinterName}") não foi encontrada; a térmica detectada automaticamente será usada. Confira em Equipamentos.`
            : thermalDetected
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
    'Autorização real NF-e 55',
    'blocked',
    'Nenhuma NF-e foi transmitida neste diagnóstico. Autorização exige uma emissão de homologação separada e autorizada pelo responsável.',
  ))
  checks.push(diagnosticCheck(
    'accreditation',
    'accreditation',
    'Credenciamento NFC-e',
    'info',
    'O diagnóstico técnico não confirma credenciamento. Solicite confirmação formal à SEFAZ da UF da loja ou ao contador.',
  ))
  checks.push(diagnosticCheck(
    'production',
    'production',
    'Emissão em produção',
    'info',
    diagnosticEnvironment === 'producao'
      ? 'NFC-e de produção habilitada pelo proprietário; o diagnóstico não transmite nota nem altera a configuração.'
      : 'Ambiente atual é homologação; o diagnóstico não habilita nem bloqueia produção.',
  ))
  return checks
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

// Nome de impressora validado contra a lista do Windows: nome salvo que
// nao existe mais cai para a termica detectada (fallback), nunca imprime
// para uma impressora fantasma nem injeta texto no PowerShell.
function resolvePrinterName(printerName, printers) {
  const requested = typeof printerName === 'string' ? printerName.trim() : ''
  if (requested) {
    const exact = printers.find(item => item.name === requested)
    if (exact) return exact.name
  }
  return printers.find(item =>
    /epson|tm-|t20|t88|tmt|receipt/i.test(`${item.name} ${item.driver}`)
  )?.name || printers.find(item => item.default)?.name || null
}

async function printWindowsText(printerName, text) {
  if (process.platform !== 'win32') throw new Error('Impressão Epson disponível apenas no Windows')
  const printers = await listWindowsPrinters()
  const printer = resolvePrinterName(printerName, printers)
  if (!printer) throw new Error('Nenhuma impressora Epson encontrada no Windows')
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'supermarket-print-'))
  try {
    const file = path.join(tempDir, 'recibo.txt')
    // UTF-8 com BOM + -Encoding UTF8: sem isso o PowerShell lia ANSI e o
    // acento do comprovante saia quebrado na Epson.
    await fs.promises.writeFile(file, `\uFEFF${text}`, 'utf8')
    const escapedPrinter = printer.replaceAll("'", "''")
    const escapedFile = file.replaceAll("'", "''")
    const script = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Content -LiteralPath '${escapedFile}' -Raw -Encoding UTF8 | Out-Printer -Name '${escapedPrinter}'`
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
    return printer
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true })
  }
}

async function printWindowsPdf(printerName, pdf) {
  if (process.platform !== 'win32') throw new Error('Impressão do DANFE disponível apenas no Windows')
  const printers = await listWindowsPrinters()
  const printer = resolvePrinterName(printerName, printers)
  if (!printer) throw new Error('Nenhuma impressora Epson encontrada no Windows')
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'supermarket-danfe-'))
  const printWindow = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  try {
    const file = path.join(tempDir, 'danfe.pdf')
    await fs.promises.writeFile(file, pdf)
    await printWindow.loadFile(file)
    // Papel termico 80mm sem escala: sem pageSize o Chromium encaixava o
    // cupom no papel padrao da impressora e o QR Code saia distorcido.
    const mediaBox = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/
      .exec(pdf.toString('latin1'))
    const pageSize = mediaBox
      ? {
          width: Math.round(Number(mediaBox[1]) * 25400 / 72),
          height: Math.round(Number(mediaBox[2]) * 25400 / 72),
        }
      : { width: 80000, height: 297000 }
    await new Promise((resolve, reject) => {
      printWindow.webContents.print(
        {
          silent: true,
          deviceName: printer,
          printBackground: true,
          pageSize,
          margins: { marginType: 'none' },
          scaleFactor: 100,
        },
        (success, failureReason) => success
          ? resolve()
          : reject(new Error(failureReason || 'A impressora recusou o DANFE.')),
      )
    })
    return printer
  } finally {
    if (!printWindow.isDestroyed()) printWindow.destroy()
    await fs.promises.rm(tempDir, { recursive: true, force: true })
  }
}

// Impressao RAW (ESC/POS) via spooler do Windows, datatype RAW: os bytes
// vao direto para a Epson, sem pagina do Chromium nem formulario/papel
// padrao do driver (causa do palmo branco no topo do cupom).
async function printWindowsRaw(printer, bytes) {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'supermarket-raw-'))
  try {
    const file = path.join(tempDir, 'danfe.bin')
    await fs.promises.writeFile(file, bytes)
    const script = [
      "$ErrorActionPreference='Stop'",
      "Add-Type -TypeDefinition @'",
      'using System; using System.IO; using System.Runtime.InteropServices;',
      'public class RawPrint {',
      ' [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]',
      ' public struct DOCINFO { public string pDocName; public string pOutputFile; public string pDatatype; }',
      ' [DllImport("winspool.Drv", CharSet=CharSet.Unicode, SetLastError=true)]',
      ' public static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);',
      ' [DllImport("winspool.Drv", SetLastError=true)] public static extern bool ClosePrinter(IntPtr handle);',
      ' [DllImport("winspool.Drv", CharSet=CharSet.Unicode, SetLastError=true)]',
      ' public static extern bool StartDocPrinter(IntPtr handle, int level, ref DOCINFO info);',
      ' [DllImport("winspool.Drv", SetLastError=true)] public static extern bool EndDocPrinter(IntPtr handle);',
      ' [DllImport("winspool.Drv", SetLastError=true)] public static extern bool StartPagePrinter(IntPtr handle);',
      ' [DllImport("winspool.Drv", SetLastError=true)] public static extern bool EndPagePrinter(IntPtr handle);',
      ' [DllImport("winspool.Drv", SetLastError=true)]',
      ' public static extern bool WritePrinter(IntPtr handle, byte[] data, int count, out int written);',
      ' public static void Send(string printer, string file) {',
      '  IntPtr h; if (!OpenPrinter(printer, out h, IntPtr.Zero))',
      '    throw new Exception("OpenPrinter falhou: " + Marshal.GetLastWin32Error());',
      '  try { var info = new DOCINFO { pDocName = "DANFE NFC-e", pDatatype = "RAW" };',
      '   if (!StartDocPrinter(h, 1, ref info))',
      '     throw new Exception("StartDocPrinter falhou: " + Marshal.GetLastWin32Error());',
      '   try { if (!StartPagePrinter(h))',
      '      throw new Exception("StartPagePrinter falhou: " + Marshal.GetLastWin32Error());',
      '    byte[] data = File.ReadAllBytes(file); int written;',
      '    if (!WritePrinter(h, data, data.Length, out written) || written != data.Length)',
      '      throw new Exception("WritePrinter falhou: " + Marshal.GetLastWin32Error());',
      '    EndPagePrinter(h);',
      '   } finally { EndDocPrinter(h); }',
      '  } finally { ClosePrinter(h); } } }',
      "'@",
      '[RawPrint]::Send($env:SUPERMARKET_PRINTER, $env:SUPERMARKET_RAW_FILE)',
    ].join('\n')
    await execFileAsync('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, env: { ...process.env, SUPERMARKET_PRINTER: printer, SUPERMARKET_RAW_FILE: file } })
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true })
  }
}

async function printWindowsDanfeHtml(printerName, authorizedXml, displayItems, displayTradeName) {
  if (process.platform !== 'win32') throw new Error('Impressão do DANFE disponível apenas no Windows')
  const printers = await listWindowsPrinters()
  const printer = resolvePrinterName(printerName, printers)
  if (!printer) throw new Error('Nenhuma impressora Epson encontrada no Windows')
  const { generateNfceDanfeEscPos } = require('./danfe-nfce.cjs')
  const bytes = generateNfceDanfeEscPos(authorizedXml, { displayItems, displayTradeName })
  await printWindowsRaw(printer, bytes)
  return printer
}

// O servidor do bridge mora em bridge-server.cjs (testável sem Electron);
// aqui o processo principal só monta as dependências reais e o ciclo de vida.
let bridge = null

// Fase 1: confirmacao nativa (fora da pagina) antes de transmitir NFC-e de
// producao. Mesmo com a pagina comprometida, a emissao exige clique humano
// no aplicativo desktop.
async function confirmProductionEmission({ model, series, number, saleTotal, cnpj }) {
  const total = Number(saleTotal)
  const { response } = await dialog.showMessageBox(mainWindow || undefined, {
    type: 'warning',
    buttons: ['Cancelar', 'Emitir em produção'],
    defaultId: 0,
    cancelId: 0,
    title: 'Confirmar NFC-e de produção',
    message: `Emitir NFC-e modelo ${model} série ${series} número ${number} em PRODUÇÃO?`,
    detail:
      `Emitente CNPJ ${cnpj}. ` +
      (Number.isFinite(total)
        ? `Valor da venda: ${total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}. `
        : '') +
      'A nota terá valor fiscal real e a numeração será consumida.',
  })
  return response === 1
}

// Confirmacao nativa para rotas fiscais sensiveis (manifestar, trocar/
// limpar CSC, remover A1): dialogo do app, fora da pagina.
async function confirmSensitiveAction({ detail }) {
  const { response } = await dialog.showMessageBox(mainWindow || undefined, {
    type: 'warning',
    buttons: ['Cancelar', 'Confirmar'],
    defaultId: 0,
    cancelId: 0,
    title: 'Confirmar ação fiscal',
    message: detail || 'Confirmar esta ação fiscal neste computador?',
    detail: 'Esta confirmação é do aplicativo desktop e não pode ser feita pela página.',
  })
  return response === 1
}

function buildBridgeDeps() {
  return {
    fiscal,
    confirmProductionEmission,
    confirmSensitiveAction,
    readDiagnosticHistory,
    saveDiagnosticReport,
    sanitizeReport,
    runDesktopDiagnosticChecks,
    listWindowsPrinters,
    printWindowsText,
    printWindowsPdf,
    printWindowsDanfeHtml,
    loadLocalNfeCertificate,
    configureLocalNfeCertificate,
    clearLocalNfeCertificate: () => fs.promises.rm(localNfeCertificatePath(), { force: true }),
    loadLocalNfceCsc,
    saveLocalNfceCsc,
    clearLocalNfceCsc,
    storeAuthorizedFiscalDocuments,
    storeAuthorizedNfeDocuments,
    storeNfeSignatureDiagnostic,
    execFileAsync,
    spawnProcess: spawn,
    appInfo: {
      platform: process.platform,
      osVersion: () => os.version(),
      electronVersion: process.versions.electron || 'unknown',
      getVersion: () => app.getVersion(),
      getUserDataPath: () => app.getPath('userData'),
    },
  }
}

function ensureBridge() {
  if (!bridge) {
    bridge = startBridgeWithFallback({
      ports: bridgePorts,
      createServer: () => createBridgeServer({
        token: bridgeToken,
        allowedOrigins: allowedBridgeOrigins,
        deps: buildBridgeDeps(),
        state: bridgeState,
      }),
      state: bridgeState,
      isQuitting: () => Boolean(app.isQuitting),
    })
  }
  return bridge
}

function startBridge() {
  ensureBridge().start()
}

function restartBridge() {
  ensureBridge().restart()
}

function stopBridge() {
  if (bridge) bridge.stop()
}



// Sessão do bridge para o preload (Fase 0/C1+M14): o token só é entregue ao
// frame principal da janela principal, numa origem esperada. A página nunca
// vê o token — quem o usa é a closure do preload.
function isAllowedBridgeSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) return false
  if (event.sender !== mainWindow.webContents) return false
  const frame = event.senderFrame
  if (!frame || frame !== mainWindow.webContents.mainFrame) return false
  let url
  try {
    url = new URL(frame.url)
  } catch {
    return false
  }
  if (url.protocol === 'file:') return true
  return url.origin === appOrigin ||
    url.origin === 'http://localhost:5173' ||
    url.origin === 'http://127.0.0.1:5173'
}

ipcMain.handle('bridge:get-session', event => {
  if (!isAllowedBridgeSender(event)) return null
  return {
    token: bridgeToken,
    port: bridgeState.activeBridgePort,
    routes: BRIDGE_ROUTES.map(route => [route.method, route.path]),
  }
})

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
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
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

  // Navegação só para origens esperadas; links externos só https no
  // navegador padrão (Fase 0/M14).
  mainWindow.webContents.on('will-navigate', (event, url) => {
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      event.preventDefault()
      return
    }
    const allowed = parsed.protocol === 'file:' ||
      parsed.origin === appOrigin ||
      parsed.origin === 'http://localhost:5173' ||
      parsed.origin === 'http://127.0.0.1:5173'
    if (!allowed) event.preventDefault()
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      if (new URL(url).protocol === 'https:') shell.openExternal(url)
    } catch {
      // URL inválida: nega sem abrir nada.
    }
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
