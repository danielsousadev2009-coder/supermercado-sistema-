// Fase 1: validacao de reserva no bridge + persistencia pre-transmissao +
// confirmacao nativa de producao. HTTP real em porta efemera, fiscal e
// banco mockados — nada toca SEFAZ nem Supabase real.
const test = require('node:test')
const assert = require('node:assert/strict')
const { createBridgeServer } = require('../src/bridge-server.cjs')
const {
  validateReservationAgainstPayload,
  validateSupabaseSession,
} = require('../src/fiscal-reservation.cjs')

const TOKEN = 'b'.repeat(64)
const CNPJ = '12345678000195'
const DOCUMENT_ID = '11111111-1111-4111-8111-111111111111'
const SALE_ID = '22222222-2222-4222-8222-222222222222'

function reservation(overrides = {}) {
  return {
    document_id: DOCUMENT_ID,
    store_id: '33333333-3333-4333-8333-333333333333',
    sale_id: SALE_ID,
    document_type: 'nfce',
    environment: 'producao',
    status: 'transmitting',
    series: 1,
    number: 7,
    access_key: null,
    store_cnpj: CNPJ,
    crt: '1',
    nfce_enabled: true,
    nfce_environment: 'producao',
    nfce_authorization_mode: 'producao',
    nfce_production_enabled: true,
    tax_confirmed: true,
    sale_snapshot: {
      sale: { id: SALE_ID, status: 'completed', total: 25.5 },
      items: [{ name: 'Arroz', total: 25.5 }],
      payments: [{ method: 'cash', amount: 25.5 }],
    },
    ...overrides,
  }
}

function authorizeBody() {
  return {
    documentId: DOCUMENT_ID,
    supabase: {
      url: 'https://example.supabase.co',
      anonKey: 'publishable-key-with-enough-length',
      accessToken: 'owner-access-token-with-enough-length',
    },
    configuration: { crt: '1', productionConfirmed: true },
    sale: {
      id: SALE_ID,
      total: 25.5,
      items: [{ name: 'Arroz', total: 25.5 }],
      payments: [{ method: 'cash', amount: 25.5 }],
    },
  }
}

async function withBridge(t, { reservationValue, confirmResult = true } = {}) {
  const calls = []
  const deps = {
    fiscal: {
      buildNfcePayload: () => ({
        valid: true, nfce: {}, cnpj: CNPJ, environment: 'producao',
        uf: 'MA', serie: 1, numero: 7,
      }),
      validateNfceRequest: () => ({ valid: true }),
      emitNfce: async input => {
        calls.push({ name: 'emitNfce', input })
        await input.deps.onSignedXml({
          signedXml: '<NFe>assinado</NFe>',
          accessKey: '2'.repeat(44),
          qrCode: 'https://example/qr',
        })
        return { success: true, status: 'authorized', accessKey: '2'.repeat(44) }
      },
      classifyNfeConnectionError: () => 'network',
      buildNfeConnectionDiagnostic: input => ({ ...input }),
    },
    loadLocalNfeCertificate: async () => ({
      cnpj: CNPJ, certificateBase64: 'ZmFrZQ==', password: 'fake',
    }),
    loadLocalNfceCsc: async () => ({ cscId: '1', csc: 'fake-csc' }),
    storeAuthorizedFiscalDocuments: async () => ({ danfe: '/tmp/danfe.pdf' }),
    reservationClientFactory: () => ({
      getReservation: async documentId => {
        calls.push({ name: 'getReservation', documentId })
        return reservationValue
      },
      attachSignedXml: async args => { calls.push({ name: 'attachSignedXml', args }) },
    }),
    confirmProductionEmission: async info => {
      calls.push({ name: 'confirmProductionEmission', info })
      return confirmResult
    },
    logger: { log() {}, error() {} },
  }
  const state = {
    activeBridgePort: 8847,
    fiscalStatus: 'blocked',
    fiscalNfeConnectionStatus: 'blocked',
    scale: { port: null, buffer: '', weight: null, stable: false, process: null },
  }
  const server = createBridgeServer({
    token: TOKEN,
    allowedOrigins: new Set(['null']),
    deps,
    state,
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  state.activeBridgePort = server.address().port
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}`
  const authorize = body => fetch(`${base}/fiscal/nfce/authorize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'null',
      'X-Supermarket-Bridge-Token': TOKEN,
    },
    body: JSON.stringify(body),
  })
  return { calls, authorize }
}

test('reserva valida: valida, confirma nativo, persiste XML e so entao emite', async t => {
  const { calls, authorize } = await withBridge(t, { reservationValue: reservation() })
  const response = await authorize(authorizeBody())
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.success, true)
  assert.deepEqual(
    calls.map(call => call.name),
    ['getReservation', 'confirmProductionEmission', 'emitNfce', 'attachSignedXml'],
  )
  assert.equal(calls[1].info.number, 7)
  assert.equal(calls[3].args.documentId, DOCUMENT_ID)
})

test('reserva divergente (numero/total/perfil) bloqueia sem emitir', async t => {
  for (const bad of [
    reservation({ number: 8 }),
    reservation({
      sale_snapshot: {
        sale: { id: SALE_ID, status: 'completed', total: 99 },
        items: [{ total: 99 }], payments: [{ amount: 99 }],
      },
    }),
    reservation({ tax_confirmed: false }),
    reservation({ status: 'authorized' }),
    reservation({ nfce_production_enabled: false }),
  ]) {
    const { calls, authorize } = await withBridge(t, { reservationValue: bad })
    const response = await authorize(authorizeBody())
    assert.equal(response.status, 409)
    const body = await response.json()
    assert.equal(body.status, 'not_transmitted')
    assert.equal(body.numberMayHaveBeenConsumed, false)
    assert.equal(calls.some(call => call.name === 'emitNfce'), false)
  }
})

test('sem sessao Supabase o bridge nao emite (pagina comprometida)', async t => {
  const { calls, authorize } = await withBridge(t, { reservationValue: reservation() })
  // reservationClientFactory mock ignora sessao; validacao real da sessao:
  assert.equal(validateSupabaseSession(null).valid, false)
  assert.equal(validateSupabaseSession({ url: 'http://evil.example', anonKey: 'x'.repeat(30), accessToken: 'y'.repeat(30) }).valid, false)
  assert.equal(validateSupabaseSession(authorizeBody().supabase).valid, true)
  const response = await authorize(authorizeBody())
  assert.equal(response.status, 200)
  assert.equal(calls[0].name, 'getReservation')
})

test('confirmacao nativa recusada nao transmite nem consome numero', async t => {
  const { calls, authorize } = await withBridge(t, {
    reservationValue: reservation(),
    confirmResult: false,
  })
  const response = await authorize(authorizeBody())
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.success, false)
  assert.equal(body.status, 'not_transmitted')
  assert.equal(body.numberMayHaveBeenConsumed, false)
  assert.equal(calls.some(call => call.name === 'emitNfce'), false)
})

test('validateReservationAgainstPayload cobre divergencias basicas', () => {
  const expected = {
    documentId: DOCUMENT_ID, documentType: 'nfce', environment: 'producao',
    series: 1, number: 7, cnpj: CNPJ, crt: '1', saleId: SALE_ID,
    saleTotal: 25.5, itemsCount: 1, itemsTotal: 25.5, paymentsTotal: 25.5,
  }
  assert.equal(validateReservationAgainstPayload(reservation(), expected).valid, true)
  assert.equal(validateReservationAgainstPayload(null, expected).valid, false)
  assert.equal(
    validateReservationAgainstPayload(reservation({ store_cnpj: '99999999000199' }), expected).valid,
    false,
  )
})
