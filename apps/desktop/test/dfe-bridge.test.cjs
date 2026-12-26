// Fase 2: rotas DF-e do bridge com HTTP real e SEFAZ mockada.
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const zlib = require('node:zlib')
const { createBridgeServer } = require('../src/bridge-server.cjs')
const fiscal = require('../src/fiscal.cjs')

const TOKEN = 'b'.repeat(64)
const CNPJ = '12345678000195'
const ACCESS_KEY = '35261212345678000195550010000001231000001234'

function request(port, path, body, token = TOKEN) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body)
    const req = http.request({
      host: '127.0.0.1', port, path, method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        'X-Supermarket-Bridge-Token': token,
      },
    }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => resolve({
        status: res.statusCode,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
      }))
    })
    req.on('error', reject)
    req.end(payload)
  })
}

async function withBridge(t, providerResult) {
  const calls = []
  const deps = {
    fiscal: {
      ...fiscal,
      validateCertificate: () => ({
        valid: true, hasCnpj: true, cnpj: CNPJ, errors: [],
      }),
      createNfeDistributionProvider: () => ({
        consultarDFe: async params => {
          calls.push({ name: 'consultarDFe', params })
          return providerResult
        },
        consultarPorChave: async params => {
          calls.push({ name: 'consultarPorChave', params })
          return providerResult.itens?.[0]
        },
      }),
      manifestIncomingNfe: async input => {
        calls.push({ name: 'manifestIncomingNfe', input })
        return { cStat: '135', xMotivo: 'Evento registrado', tpEvento: '210210' }
      },
    },
    loadLocalNfeCertificate: async () => ({
      certificateBase64: 'ZmFrZQ==', password: 'segredo-local',
    }),
    logger: { log() {}, error() {} },
    confirmSensitiveAction: async () => true,
  }
  const state = { activeBridgePort: 0, scale: {} }
  const server = createBridgeServer({
    token: TOKEN, allowedOrigins: [], deps, state,
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  state.activeBridgePort = server.address().port
  t.after(() => new Promise(resolve => server.close(resolve)))
  return { port: server.address().port, calls }
}

test('distribute em produção sem confirmação não consulta a SEFAZ', async t => {
  const { port, calls } = await withBridge(t, { itens: [], ultNSU: '0'.repeat(15), maxNSU: '0'.repeat(15), temMais: false })
  const response = await request(port, '/fiscal/nfe/distribute', {
    environment: 'producao', cnpj: CNPJ, uf: 'MA', ultNSU: '0',
  })
  assert.equal(response.status, 400)
  assert.match(response.body.error, /confirmação explícita/)
  assert.equal(calls.length, 0)
})

test('distribute retorna itens interpretados e cStat 138', async t => {
  const xml = `<resNFe><chNFe>${ACCESS_KEY}</chNFe><CNPJ>98765432000110</CNPJ>` +
    '<xNome>Fornecedor SA</xNome><vNF>10.00</vNF><cSitNFe>1</cSitNFe></resNFe>'
  const { port } = await withBridge(t, {
    itens: [{
      nsu: '000000000000001', schema: 'resNFe', chaveNfe: ACCESS_KEY,
      xmlComprimido: zlib.gzipSync(Buffer.from(xml)).toString('base64'),
    }],
    ultNSU: '000000000000001', maxNSU: '000000000000001', temMais: false,
  })
  const response = await request(port, '/fiscal/nfe/distribute', {
    environment: 'producao', productionConfirmed: true, cnpj: CNPJ, uf: 'MA', ultNSU: '0',
  })
  assert.equal(response.status, 200)
  assert.equal(response.body.cStat, '138')
  assert.equal(response.body.itens[0].parsed.issuerName, 'Fornecedor SA')
  assert.equal(response.body.itens[0].parsed.summaryOnly, true)
})

test('manifest exige token e repassa ciência com certificado local', async t => {
  const { port, calls } = await withBridge(t, { itens: [] })
  const semToken = await request(port, '/fiscal/nfe/manifest', {
    environment: 'homologacao', type: 'ciencia', accessKey: ACCESS_KEY, cnpj: CNPJ,
  }, 'token-errado')
  assert.equal(semToken.status, 401)
  assert.equal(calls.length, 0)

  const response = await request(port, '/fiscal/nfe/manifest', {
    environment: 'homologacao', type: 'ciencia', accessKey: ACCESS_KEY, cnpj: CNPJ,
  })
  assert.equal(response.status, 200)
  assert.equal(response.body.cStat, '135')
  assert.equal(calls[0].name, 'manifestIncomingNfe')
  assert.equal(calls[0].input.type, 'ciencia')
})
