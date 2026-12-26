// Retry do preload: somente requisições idempotentes são repetidas.
// POST /fiscal/nfce/authorize (e qualquer POST com efeito colateral) nunca
// é repetido em erro/timeout — repetir poderia duplicar a NFC-e na SEFAZ.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const preloadSource = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'preload.cjs'),
  'utf8',
)

const ROUTES = [
  ['GET', '/health'],
  ['POST', '/fiscal/nfce/authorize'],
  ['POST', '/fiscal/nfce/consult'],
  ['POST', '/fiscal/nfce/csc/configure'],
  ['POST', '/printer/receipt'],
]

function loadPreload(fetchImpl) {
  let exposed = null
  const sandbox = {
    window: { location: { protocol: 'file:', origin: 'null' } },
    fetch: fetchImpl,
    AbortController,
    setTimeout,
    clearTimeout,
    console,
    require: name => {
      assert.equal(name, 'electron')
      return {
        contextBridge: {
          exposeInMainWorld: (key, api) => { exposed = { key, api } },
        },
        ipcRenderer: {
          invoke: async () => ({ token: 'token-de-teste', port: 8847, routes: ROUTES }),
        },
      }
    },
  }
  vm.runInNewContext(preloadSource, sandbox)
  assert.equal(exposed.key, 'supermarketBridge')
  return exposed.api.fetch
}

test('POST authorize com erro de rede NÃO é repetido', async () => {
  let calls = 0
  const bridgeFetch = loadPreload(async () => {
    calls += 1
    throw new Error('socket hang up')
  })
  await assert.rejects(
    bridgeFetch('/fiscal/nfce/authorize', { method: 'POST', body: '{}' }),
    /NÃO foi repetida automaticamente/,
  )
  assert.equal(calls, 1)
})

test('POST authorize com timeout (abort) NÃO é repetido', async () => {
  let calls = 0
  const bridgeFetch = loadPreload(async (url, init) => {
    calls += 1
    return new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const error = new Error('The operation was aborted')
        error.name = 'AbortError'
        reject(error)
      })
    })
  })
  await assert.rejects(
    bridgeFetch('/fiscal/nfce/authorize', { method: 'POST', body: '{}', timeoutMs: 10 }),
    /NÃO foi repetida automaticamente/,
  )
  assert.equal(calls, 1)
})

test('POST com efeito colateral (CSC, impressão) também não repete', async () => {
  for (const pathName of ['/fiscal/nfce/csc/configure', '/printer/receipt']) {
    let calls = 0
    const bridgeFetch = loadPreload(async () => {
      calls += 1
      throw new Error('ECONNREFUSED')
    })
    await assert.rejects(bridgeFetch(pathName, { method: 'POST', body: '{}' }))
    assert.equal(calls, 1, pathName)
  }
})

test('GET idempotente renova a sessão e tenta de novo uma vez', async () => {
  let calls = 0
  const bridgeFetch = loadPreload(async () => {
    calls += 1
    if (calls === 1) throw new Error('ECONNREFUSED')
    return { status: 200, text: async () => '{"status":"online"}' }
  })
  const result = await bridgeFetch('/health')
  assert.equal(result.status, 200)
  assert.equal(calls, 2)
})

test('consulta NFC-e (idempotente) pode repetir uma vez', async () => {
  let calls = 0
  const bridgeFetch = loadPreload(async () => {
    calls += 1
    if (calls === 1) throw new Error('ECONNRESET')
    return { status: 200, text: async () => '{"success":true}' }
  })
  const result = await bridgeFetch('/fiscal/nfce/consult', { method: 'POST', body: '{}' })
  assert.equal(result.status, 200)
  assert.equal(calls, 2)
})
