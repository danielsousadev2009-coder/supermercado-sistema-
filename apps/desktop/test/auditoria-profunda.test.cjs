// Regressões da auditoria profunda (1.0.18) no desktop: GTIN DV, xProd,
// IE dígitos, CFOP/CSOSN no builder, raízes ICP-Brasil na atestação,
// evento DF-e de cancelamento, gate de build e confirmação nativa.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {
  buildNfcePayload, isValidGtin, withIcpBrasilRoots,
} = require('../src/fiscal.cjs')
const dfeEntry = require('../src/dfe-entry.cjs')
const { checkWebBuild } = require('../scripts/check-web-build.cjs')

const CNPJ = '11222333000181'

function nfceInput(overrides = {}) {
  const input = {
    sale: {
      number: 'VENDA-001', subtotal: 100, discount: 0, total: 100,
      items: [{
        product_id: 'p1', name: 'Produto', quantity: 2, unit_price: 50, total: 100,
        product: {
          unit: 'UN', barcode: '7891000100103',
          product_nfe_sales_profiles: {
            ncm: '22021000', cfop: '5102', origin: '0', cest_applicable: false,
            tax_confirmed_by: 'contador', tax_confirmed_at: '2026-12-25T00:00:00.000Z',
            icms: { csosn: '102' },
            pis: { cst: '49', aliquota: 0 },
            cofins: { cst: '49', aliquota: 0 },
          },
        },
      }],
      payments: [{ method: 'cash', amount: 100 }],
    },
    company: {
      cnpj: CNPJ, legalName: 'Mercado LTDA', stateRegistration: '12.345.678-9',
      street: 'Rua A', number: '100', neighborhood: 'Centro', city: 'Açailândia',
      municipalityCode: '2100055', uf: 'MA', postalCode: '65930000',
    },
    configuration: { environment: 'homologacao', crt: 1, series: 1, number: 123, troco: 0 },
    recipient: {},
  }
  return {
    ...input, ...overrides,
    configuration: { ...input.configuration, ...(overrides.configuration || {}) },
    sale: { ...input.sale, ...(overrides.sale || {}) },
    company: { ...input.company, ...(overrides.company || {}) },
  }
}

test('GTIN com DV inválido vira SEM GTIN; válido vai no XML', () => {
  assert.equal(isValidGtin('7891000100103'), true)
  assert.equal(isValidGtin('7891000100104'), false)
  const ok = buildNfcePayload(nfceInput())
  assert.equal(ok.valid, true, JSON.stringify(ok.missing))
  assert.equal(ok.nfce.produtos[0].ean, '7891000100103')
  const input = nfceInput()
  input.sale.items[0].product.barcode = '7891000100104'
  const semGtin = buildNfcePayload(input)
  assert.equal(semGtin.valid, true, JSON.stringify(semGtin.missing))
  assert.equal(semGtin.nfce.produtos[0].ean, undefined)
})

test('xProd truncado em 120 e IE só dígitos', () => {
  // Em homologacao o primeiro xProd e o texto fixo da SEFAZ (rejeicao 373);
  // o truncamento do nome real vale em producao.
  const input = nfceInput({
    configuration: { environment: 'producao', productionConfirmed: true },
  })
  input.sale.items[0].name = 'A'.repeat(200)
  const built = buildNfcePayload(input)
  assert.equal(built.valid, true, JSON.stringify(built.missing))
  assert.equal(built.nfce.produtos[0].descricao.length, 120)
  assert.equal(built.nfce.emitente.inscricaoEstadual, '123456789')
})

test('CFOP fora da lista da NFC-e é barrado localmente', () => {
  const input = nfceInput()
  input.sale.items[0].product.product_nfe_sales_profiles.cfop = '6102'
  const built = buildNfcePayload(input)
  assert.equal(built.valid, false)
  assert.match(built.missing.join(','), /CFOP 6102 não é aceito na NFC-e/)
})

test('CRT 2 com perfil CSOSN dá erro local claro', () => {
  const built = buildNfcePayload(nfceInput({ configuration: { crt: 2 } }))
  assert.equal(built.valid, false)
  assert.match(built.missing.join(','), /CRT 2 usa CST/)
})

test('atestação anexa raízes ICP-Brasil quando o PFX não traz raiz', () => {
  const roots = withIcpBrasilRoots([])
  assert.ok(roots.length >= 1)
  // Idempotente: cadeia que já tem raiz não duplica.
  assert.equal(withIcpBrasilRoots(roots).length, roots.length)
})

test('evento DF-e 110111 vira parsed de cancelamento', () => {
  const xml = '<procEventoNFe><evento><infEvento>' +
    '<chNFe>35261212345678000195550010000000011000000017</chNFe>' +
    '<tpEvento>110111</tpEvento><descEvento>Cancelamento</descEvento>' +
    '</infEvento></evento></procEventoNFe>'
  const enriched = dfeEntry.enrichDistributionItem({
    schema: 'procEventoNFe', xmlDecoded: xml,
  })
  assert.equal(enriched.parsed.kind, 'event')
  assert.equal(enriched.parsed.situation, '3')
  assert.equal(enriched.tipoEvento, '110111')
  assert.equal(enriched.chaveNfe, '35261212345678000195550010000000011000000017')
})

test('gate de build falha sem web/env e passa com bundle completo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenira-web-build-'))
  try {
    assert.ok(checkWebBuild(dir).length > 0)
    fs.mkdirSync(path.join(dir, 'assets'))
    fs.writeFileSync(path.join(dir, 'index.html'), '<div id="root"></div>')
    fs.writeFileSync(path.join(dir, 'assets', 'index.js'), 'console.log(1)')
    assert.match(checkWebBuild(dir).join(','), /VITE_SUPABASE_URL/)
    fs.writeFileSync(path.join(dir, 'assets', 'index.js'),
      'const u="https://exemplo.supabase.co"')
    assert.deepEqual(checkWebBuild(dir), [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('bridge: rota sensível sem confirmação nativa não executa', async t => {
  const { createBridgeServer } = require('../src/bridge-server.cjs')
  const fiscal = require('../src/fiscal.cjs')
  let cleared = false
  const server = createBridgeServer({
    token: 'token-teste',
    allowedOrigins: new Set(['null']),
    deps: {
      fiscal,
      logger: { log() {}, error() {} },
      clearLocalNfceCsc: async () => { cleared = true },
      // Sem confirmSensitiveAction: fail-closed.
    },
    state: { activeBridgePort: 0, scale: {} },
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/fiscal/nfce/csc/clear`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', Origin: 'null',
        'X-Supermarket-Bridge-Token': 'token-teste',
      },
      body: JSON.stringify({ environment: 'producao' }),
    })
  assert.equal(response.status, 403)
  assert.equal(cleared, false)
})
