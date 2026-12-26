// Lock por documentId no bridge + nunca 'not_transmitted' com XML vinculado.
const test = require('node:test')
const assert = require('node:assert/strict')
const { createBridgeServer } = require('../src/bridge-server.cjs')

const TOKEN = 'b'.repeat(64)
const CNPJ = '12345678000195'
const DOCUMENT_ID = '123e4567-e89b-42d3-a456-426614174002'
const SALE_ID = '123e4567-e89b-42d3-a456-426614174001'

function makeDeps({ emitNfce }) {
  return {
    fiscal: {
      buildNfcePayload: () => ({
        valid: true, nfce: {}, cnpj: CNPJ, environment: 'homologacao',
        uf: 'MA', serie: 1, numero: 1,
      }),
      validateNfceRequest: () => ({ valid: true }),
      emitNfce,
      classifyNfeConnectionError: () => 'network',
      buildNfeConnectionDiagnostic: input => ({ ...input }),
    },
    loadLocalNfeCertificate: async () => ({ cnpj: CNPJ, certificateBase64: 'x', password: 'y' }),
    loadLocalNfceCsc: async () => ({ cscId: '1', csc: 'segredo-teste' }),
    storeAuthorizedFiscalDocuments: async () => ({}),
    reservationClientFactory: () => ({
      getReservation: async documentId => ({
        document_id: documentId,
        sale_id: SALE_ID,
        document_type: 'nfce',
        environment: 'homologacao',
        status: 'transmitting',
        series: 1,
        number: 1,
        store_cnpj: CNPJ,
        crt: '1',
        tax_confirmed: true,
        sale_snapshot: {
          sale: { id: SALE_ID, status: 'completed', total: 10 },
          items: [{ total: 10 }],
          payments: [{ amount: 10 }],
        },
      }),
      attachSignedXml: async () => {},
    }),
    appInfo: {
      platform: 'win32',
      osVersion: () => 'Windows 11',
      electronVersion: '42.0.0',
      getVersion: () => '1.0.9',
      getUserDataPath: () => '/tmp/user-data',
    },
    logger: { log() {}, error() {} },
  }
}

async function withBridge(t, deps) {
  const state = {
    activeBridgePort: 8847,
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
  const authorize = () => fetch(`http://127.0.0.1:${state.activeBridgePort}/fiscal/nfce/authorize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'null',
      'X-Supermarket-Bridge-Token': TOKEN,
    },
    body: JSON.stringify({
      documentId: DOCUMENT_ID,
      configuration: { crt: '1', environment: 'homologacao' },
      sale: { id: SALE_ID, total: 10, items: [{ total: 10 }], payments: [{ amount: 10 }] },
      supabase: {},
    }),
  })
  return { authorize }
}

test('segunda transmissão simultânea do mesmo documento recebe 409 incerto, sem transmitir', async t => {
  let emitCalls = 0
  let releaseEmit
  const emitGate = new Promise(resolve => { releaseEmit = resolve })
  const { authorize } = await withBridge(t, makeDeps({
    emitNfce: async () => {
      emitCalls += 1
      await emitGate
      return { success: true, status: 'authorized', accessKey: '1'.repeat(44) }
    },
  }))

  const first = authorize()
  // Espera a primeira entrar no emitNfce (lock tomado).
  await new Promise(resolve => setTimeout(resolve, 50))
  const secondResponse = await authorize()
  const second = await secondResponse.json()
  assert.equal(secondResponse.status, 409)
  assert.equal(second.status, 'transmission_error')
  assert.equal(second.numberMayHaveBeenConsumed, true)
  assert.equal(emitCalls, 1)

  releaseEmit()
  const firstResponse = await first
  assert.equal(firstResponse.status, 200)
  assert.equal(emitCalls, 1)

  // Depois de terminar, o lock é liberado (nova chamada chega ao emit).
  const thirdResponse = await authorize()
  assert.equal(thirdResponse.status, 200)
  assert.equal(emitCalls, 2)
})

test('resultado not_transmitted com XML vinculado vira transmission_error', async t => {
  const { authorize } = await withBridge(t, makeDeps({
    emitNfce: async ({ deps }) => {
      await deps.onSignedXml({
        signedXml: '<NFe>assinado</NFe>',
        accessKey: '2'.repeat(44),
        qrCode: 'https://example.invalid/qr',
      })
      return {
        success: false,
        status: 'not_transmitted',
        error: 'Falha genérica depois de assinar.',
        numberMayHaveBeenConsumed: false,
      }
    },
  }))
  const response = await authorize()
  const body = await response.json()
  assert.equal(body.status, 'transmission_error')
  assert.equal(body.numberMayHaveBeenConsumed, true)
  assert.match(body.error, /consulte a situação pela chave/)
})

test('exceção depois de vincular o XML nunca responde not_transmitted', async t => {
  const { authorize } = await withBridge(t, makeDeps({
    emitNfce: async ({ deps }) => {
      await deps.onSignedXml({
        signedXml: '<NFe>assinado</NFe>',
        accessKey: '3'.repeat(44),
        qrCode: 'https://example.invalid/qr',
      })
      throw new Error('processo interrompido após assinar')
    },
  }))
  const response = await authorize()
  const body = await response.json()
  assert.equal(body.status, 'transmission_error')
  assert.equal(body.numberMayHaveBeenConsumed, true)
})

test('falha antes de assinar continua not_transmitted (número reciclável)', async t => {
  const { authorize } = await withBridge(t, makeDeps({
    emitNfce: async () => { throw new Error('certificado ilegível') },
  }))
  const response = await authorize()
  const body = await response.json()
  assert.equal(body.status, 'not_transmitted')
  assert.equal(body.numberMayHaveBeenConsumed, false)
})
