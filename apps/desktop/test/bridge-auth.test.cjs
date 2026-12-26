// Autenticação do bridge (Fase 0/C1+M14): token obrigatório em todas as
// rotas, Host validado contra DNS rebinding, Origin só como CORS.
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const {
  createBridgeServer,
  isAllowedHost,
  isValidBridgeToken,
} = require('../src/bridge-server.cjs')

const TOKEN = 'b'.repeat(64)
const CNPJ = '12345678000195'

function makeFixture() {
  const calls = []
  const record = name => async (...args) => { calls.push(name); return { success: true } }
  const deps = {
    fiscal: {
      validateNfceConnectionRequest: () => ({ valid: true, cnpj: CNPJ, uf: 'MA', environment: 'homologacao' }),
      testNfceConnection: record('fiscal.testNfceConnection'),
      buildNfcePayload: () => ({ valid: true, nfce: {}, cnpj: CNPJ, environment: 'homologacao', uf: 'MA' }),
      validateNfceRequest: () => ({ valid: true }),
      emitNfce: record('fiscal.emitNfce'),
      classifyNfeConnectionError: () => 'network',
      buildNfeConnectionDiagnostic: input => ({ ...input }),
    },
    readDiagnosticHistory: record('readDiagnosticHistory'),
    saveDiagnosticReport: record('saveDiagnosticReport'),
    sanitizeReport: report => report,
    runDesktopDiagnosticChecks: record('runDesktopDiagnosticChecks'),
    listWindowsPrinters: record('listWindowsPrinters'),
    printWindowsText: record('printWindowsText'),
    loadLocalNfeCertificate: async () => ({ certificateBase64: 'ZmFrZQ==', password: 'x', cnpj: CNPJ }),
    configureLocalNfeCertificate: record('configureLocalNfeCertificate'),
    clearLocalNfeCertificate: record('clearLocalNfeCertificate'),
    loadLocalNfceCsc: async () => ({ cscId: '000001', csc: 'segredo-fake' }),
    saveLocalNfceCsc: record('saveLocalNfceCsc'),
    clearLocalNfceCsc: record('clearLocalNfceCsc'),
    storeAuthorizedFiscalDocuments: record('storeAuthorizedFiscalDocuments'),
    storeAuthorizedNfeDocuments: record('storeAuthorizedNfeDocuments'),
    storeNfeSignatureDiagnostic: record('storeNfeSignatureDiagnostic'),
    execFileAsync: record('execFileAsync'),
    spawnProcess: () => { throw new Error('spawn inesperado') },
    appInfo: {
      platform: 'win32',
      osVersion: () => 'Windows 11',
      electronVersion: '42.0.0',
      getVersion: () => '1.0.4',
      getUserDataPath: () => '/tmp/user-data',
    },
    logger: { log() {}, error() {} },
  }
  const state = {
    activeBridgePort: 8847,
    fiscalStatus: 'blocked',
    fiscalNfeConnectionStatus: 'blocked',
    scale: { port: null, buffer: '', weight: null, stable: false, process: null },
  }
  return { deps, state, calls }
}

async function withBridge(t) {
  const fixture = makeFixture()
  const server = createBridgeServer({
    token: TOKEN,
    allowedOrigins: new Set(['null', 'http://localhost:5173', 'https://supermercado-sistema.vercel.app']),
    deps: fixture.deps,
    state: fixture.state,
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  fixture.state.activeBridgePort = server.address().port
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}`
  const call = (path, { method = 'GET', body, headers = {} } = {}) => fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  // Requisição crua para controlar o header Host (fetch não permite).
  const raw = (path, headers = {}) => new Promise((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1',
      port: server.address().port,
      path,
      method: 'GET',
      headers,
    }, response => {
      response.resume()
      response.on('end', () => resolve(response.statusCode))
    })
    request.on('error', reject)
    request.end()
  })
  return { ...fixture, server, call, raw }
}

test('sem token: 401 em health, NFC-e, impressão e apagar certificado — fiscal com zero chamadas', async t => {
  const { call, calls } = await withBridge(t)
  const attempts = [
    ['/health', { method: 'GET' }],
    ['/fiscal/nfce/authorize', { method: 'POST', body: { documentId: '123e4567-e89b-42d3-a456-426614174000' } }],
    ['/fiscal/nfce/status', { method: 'POST', body: { cnpj: CNPJ } }],
    ['/printer/receipt', { method: 'POST', body: { sale: { receiptText: 'x' } } }],
    ['/fiscal/nfe/certificate/clear', { method: 'POST', body: {} }],
    ['/fiscal/nfce/csc/clear', { method: 'POST', body: {} }],
    ['/diagnostics/run', { method: 'POST', body: {} }],
  ]
  for (const [path, options] of attempts) {
    const response = await call(path, options)
    assert.equal(response.status, 401, `${options.method} ${path} sem token deveria ser 401`)
    const body = await response.json()
    assert.equal(body.bridge, undefined, '401 não deve revelar a identidade do serviço')
  }
  assert.deepEqual(calls, [], 'nenhuma dependência deveria ter sido chamada sem token')
})

test('token errado ou de outro comprimento: 401 sem exceção', async t => {
  const { call } = await withBridge(t)
  for (const wrong of ['c'.repeat(64), 'curto', `${TOKEN}x`, '']) {
    const response = await call('/health', { headers: { 'X-Supermarket-Bridge-Token': wrong } })
    assert.equal(response.status, 401)
  }
})

test('token certo sem Origin (preload) e com Origin permitida: 200 com CORS ecoado', async t => {
  const { call } = await withBridge(t)
  const semOrigin = await call('/health', { headers: { 'X-Supermarket-Bridge-Token': TOKEN } })
  assert.equal(semOrigin.status, 200)
  const comOrigin = await call('/health', {
    headers: { Origin: 'http://localhost:5173', 'X-Supermarket-Bridge-Token': TOKEN },
  })
  assert.equal(comOrigin.status, 200)
  assert.equal(comOrigin.headers.get('access-control-allow-origin'), 'http://localhost:5173')
})

test('Host estranho ou porta errada: 403 mesmo com token válido', async t => {
  const { raw, state } = await withBridge(t)
  assert.equal(await raw('/health', { Host: 'evil.example', 'X-Supermarket-Bridge-Token': TOKEN }), 403)
  assert.equal(await raw('/health', { Host: `127.0.0.1:${state.activeBridgePort + 1}`, 'X-Supermarket-Bridge-Token': TOKEN }), 403)
  assert.equal(await raw('/health', { Host: `localhost:${state.activeBridgePort}`, 'X-Supermarket-Bridge-Token': TOKEN }), 200)
})

test('preflight: origem permitida 204 sem token; origem estranha sem CORS', async t => {
  const { call } = await withBridge(t)
  const ok = await call('/fiscal/nfce/authorize', {
    method: 'OPTIONS',
    headers: { Origin: 'https://supermercado-sistema.vercel.app', 'Access-Control-Request-Method': 'POST' },
  })
  assert.equal(ok.status, 204)
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://supermercado-sistema.vercel.app')

  const estranha = await call('/fiscal/nfce/authorize', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
  })
  assert.equal(estranha.status, 403)
  assert.equal(estranha.headers.get('access-control-allow-origin'), null)
})

test('helpers de Host e token', () => {
  assert.equal(isAllowedHost('127.0.0.1:8847', 8847), true)
  assert.equal(isAllowedHost('localhost:8848', 8848), true)
  assert.equal(isAllowedHost('127.0.0.1', 8847), true)
  assert.equal(isAllowedHost('evil.example:8847', 8847), false)
  assert.equal(isAllowedHost('127.0.0.1.evil.example:8847', 8847), false)
  assert.equal(isAllowedHost(undefined, 8847), false)
  assert.equal(isValidBridgeToken(TOKEN, TOKEN), true)
  assert.equal(isValidBridgeToken('c'.repeat(64), TOKEN), false)
  assert.equal(isValidBridgeToken(undefined, TOKEN), false)
  assert.equal(isValidBridgeToken(TOKEN, ''), false)
})
