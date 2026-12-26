// Testes comportamentais do bridge local (Fase 0/C7): HTTP real em porta
// efêmera, dependências mockadas — nenhum teste toca SEFAZ, PowerShell,
// safeStorage ou disco da loja.
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { createBridgeServer, startBridgeWithFallback } = require('../src/bridge-server.cjs')
const { isAllowedBridgeRoute, BRIDGE_ROUTES } = require('../src/bridge-routes.cjs')

const TOKEN = 'a'.repeat(64)
const CNPJ = '12345678000195'

function makeDeps(overrides = {}) {
  const calls = []
  const record = (name, result) => async (...args) => {
    calls.push({ name, args })
    if (result instanceof Error) throw result
    return typeof result === 'function' ? result(...args) : result
  }
  let csc = null
  let certificate = null
  const deps = {
    fiscal: {
      validateCertificate: () => ({
        valid: true, hasCnpj: true, hasClientAuth: true, cnpj: CNPJ,
        subject: 'CN=LOJA', issuer: 'ICP-Brasil', warnings: [], errors: [],
        validFrom: new Date('2026-01-01'), expiresAt: new Date('2027-01-01'),
        isIcpBrasil: true,
      }),
      validateNfceConnectionRequest: body => ({ valid: true, cnpj: CNPJ, uf: 'MA', environment: body.environment || 'homologacao' }),
      testNfceConnection: record('fiscal.testNfceConnection', { success: true, status: '107', message: 'ok' }),
      buildNfcePayload: () => ({ valid: true, nfce: {}, cnpj: CNPJ, environment: 'homologacao', uf: 'MA', serie: 1, numero: 1 }),
      validateNfceRequest: () => ({ valid: true }),
      emitNfce: record('fiscal.emitNfce', { success: true, status: 'authorized', accessKey: '1'.repeat(44) }),
      classifyNfeConnectionError: () => 'network',
      buildNfeConnectionDiagnostic: input => ({ ...input }),
    },
    readDiagnosticHistory: record('readDiagnosticHistory', [{ id: 'r1' }]),
    saveDiagnosticReport: record('saveDiagnosticReport', [{ id: 'r2' }]),
    sanitizeReport: report => report,
    runDesktopDiagnosticChecks: record('runDesktopDiagnosticChecks', [{ id: 'desktop', status: 'ok' }]),
    listWindowsPrinters: record('listWindowsPrinters', [{ name: 'EPSON TM-T20X', port: 'USB001', default: true, driver: 'EPSON' }]),
    printWindowsText: record('printWindowsText', 'EPSON TM-T20X'),
    printWindowsPdf: record('printWindowsPdf', 'EPSON TM-T20X'),
    loadLocalNfeCertificate: async () => certificate,
    configureLocalNfeCertificate: record('configureLocalNfeCertificate', { valid: true, cnpj: CNPJ }),
    clearLocalNfeCertificate: async () => { certificate = null; calls.push({ name: 'clearLocalNfeCertificate', args: [] }) },
    loadLocalNfceCsc: async () => csc,
    saveLocalNfceCsc: async ({ cscId, csc: secret }) => {
      csc = { cscId, csc: secret }
      calls.push({ name: 'saveLocalNfceCsc', args: [{ cscId }] })
      return { cscId }
    },
    clearLocalNfceCsc: async () => { csc = null; calls.push({ name: 'clearLocalNfceCsc', args: [] }) },
    storeAuthorizedFiscalDocuments: record('storeAuthorizedFiscalDocuments', { danfe: '/tmp/danfe.pdf' }),
    storeAuthorizedNfeDocuments: record('storeAuthorizedNfeDocuments', {}),
    storeNfeSignatureDiagnostic: record('storeNfeSignatureDiagnostic', {}),
    execFileAsync: record('execFileAsync', { stdout: '' }),
    // Fase 1: reserva validada no banco (mock) antes de emitir.
    reservationClientFactory: () => ({
      getReservation: async documentId => ({
        document_id: documentId,
        sale_id: '123e4567-e89b-42d3-a456-426614174001',
        document_type: 'nfce',
        environment: 'homologacao',
        status: 'transmitting',
        series: 1,
        number: 1,
        store_cnpj: CNPJ,
        crt: '1',
        tax_confirmed: true,
        sale_snapshot: {
          sale: { id: '123e4567-e89b-42d3-a456-426614174001', status: 'completed', total: 10 },
          items: [{ total: 10 }],
          payments: [{ amount: 10 }],
        },
      }),
      attachSignedXml: async () => {},
    }),
    spawnProcess: () => { throw new Error('spawn não deveria ser chamado neste teste') },
    confirmSensitiveAction: async () => true,
    appInfo: {
      platform: 'win32',
      osVersion: () => 'Windows 11',
      electronVersion: '42.0.0',
      getVersion: () => '1.0.4',
      getUserDataPath: () => '/tmp/user-data',
    },
    logger: { log() {}, error() {} },
    ...overrides,
  }
  return {
    deps,
    calls,
    setCertificate(value) { certificate = value },
    setCsc(value) { csc = value },
  }
}

function makeState() {
  return {
    activeBridgePort: 8847,
    fiscalStatus: 'blocked',
    fiscalNfeConnectionStatus: 'blocked',
    scale: { port: null, buffer: '', weight: null, stable: false, process: null },
  }
}

async function withBridge(t, overrides) {
  const fixture = makeDeps(overrides)
  const state = makeState()
  const server = createBridgeServer({
    token: TOKEN,
    allowedOrigins: new Set(['null', 'http://localhost:5173', 'https://supermercado-sistema.vercel.app']),
    deps: fixture.deps,
    state,
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  state.activeBridgePort = server.address().port
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}`
  const call = (path, { method = 'GET', body, headers = {}, rawBody } = {}) => fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body),
  })
  const authed = (path, options = {}) => call(path, {
    ...options,
    headers: { Origin: 'null', 'X-Supermarket-Bridge-Token': TOKEN, ...(options.headers || {}) },
  })
  return { ...fixture, state, server, base, call, authed }
}

test('health autenticado (Origin null + token) responde identidade e porta', async t => {
  const { authed, state } = await withBridge(t)
  const response = await authed('/health')
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.bridge, 'supermarket-desktop')
  assert.equal(body.port, state.activeBridgePort)
  assert.equal(body.version, '1.0.4')
})

test('Origin null sem token ou com token errado é recusado', async t => {
  const { call } = await withBridge(t)
  const semToken = await call('/health', { headers: { Origin: 'null' } })
  assert.equal(semToken.status, 401)
  const errado = await call('/health', { headers: { Origin: 'null', 'X-Supermarket-Bridge-Token': 'errado' } })
  assert.equal(errado.status, 401)
})

test('Origin estranha é recusada mesmo com token', async t => {
  const { call } = await withBridge(t)
  const response = await call('/health', {
    headers: { Origin: 'https://evil.example', 'X-Supermarket-Bridge-Token': TOKEN },
  })
  assert.equal(response.status, 403)
  assert.equal(response.headers.get('access-control-allow-origin'), null)
})

test('preflight de origem permitida responde 204 com CORS e private-network', async t => {
  const { call } = await withBridge(t)
  const response = await call('/health', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://supermercado-sistema.vercel.app',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Private-Network': 'true',
    },
  })
  assert.equal(response.status, 204)
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://supermercado-sistema.vercel.app')
  assert.equal(response.headers.get('access-control-allow-private-network'), 'true')
})

test('rota inexistente e método errado retornam 404; NFC-e desconhecida tem 404 modelo 65', async t => {
  const { authed } = await withBridge(t)
  assert.equal((await authed('/nao-existe')).status, 404)
  assert.equal((await authed('/health', { method: 'POST', body: {} })).status, 404)
  const nfce = await authed('/fiscal/nfce/inexistente', { method: 'POST', body: {} })
  assert.equal(nfce.status, 404)
  assert.equal((await nfce.json()).model, '65')
})

test('JSON inválido não derruba o servidor', async t => {
  const { authed } = await withBridge(t)
  const response = await authed('/printer/test', { method: 'POST', rawBody: '{quebrado' })
  assert.ok(response.status >= 400)
  assert.equal((await authed('/health')).status, 200)
})

test('impressoras e impressão usam os mocks; falha da impressora vira erro tratado', async t => {
  const { authed, calls } = await withBridge(t)
  const printers = await (await authed('/printers')).json()
  assert.equal(printers.printers[0].name, 'EPSON TM-T20X')

  const testPrint = await authed('/printer/test', { method: 'POST', body: {} })
  assert.equal(testPrint.status, 200)
  const receipt = await authed('/printer/receipt', {
    method: 'POST',
    body: { sale: { receiptText: 'RECIBO TESTE' } },
  })
  assert.equal(receipt.status, 200)
  const printed = calls.filter(call => call.name === 'printWindowsText').map(call => call.args[1])
  assert.ok(printed.some(text => text.includes('Teste de impressao')))
  assert.ok(printed.some(text => text.includes('RECIBO TESTE')))
})

test('DANFE PDF: imprime PDF válido e recusa arquivo que não é PDF', async t => {
  const { authed, calls } = await withBridge(t)
  const pdf = Buffer.from('%PDF-1.4 danfe').toString('base64')
  const ok = await authed('/printer/danfe-pdf', {
    method: 'POST', body: { danfeBase64: pdf },
  })
  assert.equal(ok.status, 200)
  const printed = calls.filter(call => call.name === 'printWindowsPdf')
  assert.equal(printed.length, 1)
  assert.equal(printed[0].args[1].subarray(0, 4).toString(), '%PDF')
  const bad = await authed('/printer/danfe-pdf', {
    method: 'POST',
    body: { danfeBase64: Buffer.from('nao e pdf').toString('base64') },
  })
  assert.equal(bad.status, 400)
  assert.equal(isAllowedBridgeRoute('POST', '/printer/danfe-pdf'), true)
})

test('falha de impressão retorna 501 e o servidor continua vivo', async t => {
  const { authed } = await withBridge(t, {
    printWindowsText: async () => { throw new Error('impressora desligada') },
  })
  const response = await authed('/printer/test', { method: 'POST', body: {} })
  assert.equal(response.status, 501)
  assert.match((await response.json()).error, /desligada/)
  assert.equal((await authed('/health')).status, 200)
})

test('CSC: configure/status/clear sem vazar o segredo nas respostas', async t => {
  const { authed } = await withBridge(t)
  const secret = 'CSC-SECRETO-123456'
  const configured = await authed('/fiscal/nfce/csc/configure', {
    method: 'POST',
    body: { cscId: '000001', csc: secret, environment: 'producao' },
  })
  assert.equal(configured.status, 200)
  assert.ok(!(await configured.text()).includes(secret))

  const status = await authed('/fiscal/nfce/csc/status')
  const statusBody = await status.json()
  assert.equal(statusBody.configured, true)
  assert.equal(statusBody.cscId, '000001')
  assert.ok(!JSON.stringify(statusBody).includes(secret))

  assert.equal((await authed('/fiscal/nfce/csc/clear', { method: 'POST', body: { environment: 'producao' } })).status, 200)
  assert.equal((await (await authed('/fiscal/nfce/csc/status')).json()).configured, false)

  const semAmbiente = await authed('/fiscal/nfce/csc/configure', {
    method: 'POST',
    body: { cscId: '1', csc: secret },
  })
  assert.equal(semAmbiente.status, 400)
  assert.match((await semAmbiente.json()).error, /ambiente do CSC/)
})

test('certificado: status reflete o mock e clear remove', async t => {
  const fixture = await withBridge(t)
  fixture.setCertificate({ certificateBase64: 'ZmFrZQ==', password: 'senha-fake', cnpj: CNPJ })
  const status = await (await fixture.authed('/fiscal/nfe/certificate/status')).json()
  assert.equal(status.configured, true)
  assert.equal(status.certificate.cnpj, CNPJ)
  assert.ok(!JSON.stringify(status).includes('senha-fake'))

  assert.equal((await fixture.authed('/fiscal/nfe/certificate/clear', { method: 'POST', body: {} })).status, 200)
  assert.equal((await (await fixture.authed('/fiscal/nfe/certificate/status')).json()).configured, false)
})

test('NFC-e status/authorize repassam ao fiscal mockado com CSC local', async t => {
  const fixture = await withBridge(t)
  fixture.setCertificate({ certificateBase64: 'ZmFrZQ==', password: 'senha-fake', cnpj: CNPJ })
  fixture.setCsc({ cscId: '000001', csc: 'CSC-SECRETO-123456' })

  const status = await fixture.authed('/fiscal/nfce/status', {
    method: 'POST',
    body: { cnpj: CNPJ, environment: 'homologacao' },
  })
  assert.equal(status.status, 200)
  assert.equal((await status.json()).cscConfigured, true)

  const authorize = await fixture.authed('/fiscal/nfce/authorize', {
    method: 'POST',
    body: {
      documentId: '123e4567-e89b-42d3-a456-426614174000',
      configuration: { environment: 'homologacao', crt: '1' },
      sale: {
        id: '123e4567-e89b-42d3-a456-426614174001', total: 10,
        items: [{ total: 10 }], payments: [{ amount: 10 }],
      },
    },
  })
  assert.equal(authorize.status, 200)
  const emit = fixture.calls.find(call => call.name === 'fiscal.emitNfce')
  assert.ok(emit, 'emitNfce deveria ter sido chamado')
  assert.equal(emit.args[0].cscId, '000001')
})

test('diagnósticos: history e run usam os mocks', async t => {
  const { authed } = await withBridge(t)
  assert.equal((await (await authed('/diagnostics/history')).json()).reports.length, 1)
  const run = await authed('/diagnostics/run', { method: 'POST', body: { expectedCnpj: CNPJ } })
  assert.equal(run.status, 200)
  const body = await run.json()
  assert.equal(body.success, true)
  assert.equal(body.report.nfeTransmitted, false)
})

test('balança sem conexão responde estado vazio', async t => {
  const { authed } = await withBridge(t)
  const body = await (await authed('/scale/status')).json()
  assert.deepEqual(body, { connected: false, port: null, stable: false, weight: null })
})

test('fallback de porta: primeira ocupada sobe na seguinte', async t => {
  const blocker = http.createServer()
  await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => blocker.close(resolve)))
  const occupied = blocker.address().port

  const fixture = makeDeps()
  const state = makeState()
  const bridge = startBridgeWithFallback({
    ports: [occupied, 0],
    createServer: () => createBridgeServer({
      token: TOKEN,
      allowedOrigins: new Set(['null']),
      deps: fixture.deps,
      state,
    }),
    state,
    logger: { log() {}, error() {} },
  })
  t.after(() => bridge.stop())
  bridge.start()
  await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error('bridge não subiu na porta de fallback')), 5000)
    const check = () => {
      if (bridge.server && bridge.server.listening) {
        clearTimeout(deadline)
        resolve()
      } else {
        setTimeout(check, 25)
      }
    }
    check()
  })
  assert.notEqual(bridge.server.address().port, occupied)
})

test('allowlist do preload: só rotas/métodos usados pela web', () => {
  assert.ok(BRIDGE_ROUTES.length >= 20)
  assert.equal(isAllowedBridgeRoute('GET', '/health'), true)
  assert.equal(isAllowedBridgeRoute('POST', '/fiscal/nfce/authorize'), true)
  assert.equal(isAllowedBridgeRoute('GET', '/scale/status'), false)
  assert.equal(isAllowedBridgeRoute('POST', '/fiscal/nfe/authorize'), false)
  assert.equal(isAllowedBridgeRoute('DELETE', '/health'), false)
  assert.equal(isAllowedBridgeRoute('GET', 'https://evil.example/health'), false)
  assert.equal(isAllowedBridgeRoute('GET', '//evil.example/health'), false)
  assert.equal(isAllowedBridgeRoute('GET', '/health?x=1'), false)
  assert.equal(isAllowedBridgeRoute('GET', '/../health'), false)
})
