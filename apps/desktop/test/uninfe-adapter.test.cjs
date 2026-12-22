const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createAdapter, buildUnsignedNfceXml, validAccessKey } = require('../src/uninfe-adapter.cjs')

test('UniNFe adapter creates file folders and an automatic XML configuration', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'zenira-uninfe-'))
  try {
    const adapter = createAdapter({ userDataPath: temp })
    await adapter.prepare({
      environment: 'homologacao',
      cnpj: '11222333000181',
      uf: 'MA',
      cscId: '1',
      csc: '1234567890abcdef',
    })
    const status = await adapter.status()
    assert.equal(status.provider, 'UniNFe Monitor')
    assert.ok(status.configuredFolders)
    assert.ok((await fs.readdir(status.folders.general)).includes('uninfe-alt-con.xml'))
  } finally {
    await fs.rm(temp, { recursive: true, force: true })
  }
})

test('UniNFe adapter queues unsigned NFC-e model 65 without transmitting directly', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'zenira-uninfe-'))
  try {
    const payload = {
      issuer: {
        cnpj: '11222333000181',
        legalName: 'Mercado de Teste',
        tradeName: 'Mercado Teste',
        stateRegistration: '123456789',
        street: 'Rua de Teste',
        number: '100',
        neighborhood: 'Centro',
        city: 'Acailandia',
        uf: 'MA',
        postalCode: '65930000',
        municipalityCode: '2100055',
      },
      configuration: {
        environment: 'homologacao',
        crt: 1,
        series: 1,
        number: 12,
        naturezaOperacao: 'VENDA AO CONSUMIDOR',
      },
      sale: {
        id: 'sale-test',
        number: 'V-12',
        total: 10,
        discount: 0,
        items: [{
          product_id: 'product-test',
          name: 'Produto',
          quantity: 1,
          unit_price: 10,
          total: 10,
          product: {
            unit: 'UN',
            product_nfe_sales_profiles: {
              ncm: '22021000',
              cfop: '5102',
              origin: '0',
              icms: { csosn: '102' },
              pis: { cst: '07' },
              cofins: { cst: '07' },
            },
          },
        }],
        payments: [{ method: 'cash', amount: 10 }],
      },
    }
    const prepared = buildUnsignedNfceXml(payload)
    assert.match(prepared.xml, /<mod>65<\/mod>/)
    assert.match(prepared.xml, /<tpAmb>2<\/tpAmb>/)

    const adapter = createAdapter({ userDataPath: temp })
    const documentId = '123e4567-e89b-42d3-a456-426614174000'
    const operation = await adapter.submitXml({
      documentId,
      model: '65',
      nfe: prepared.nfe,
      environment: 'homologacao',
      series: prepared.series,
      number: prepared.number,
      cnpj: prepared.cnpj,
    })
    assert.equal(validAccessKey(operation.accessKey, '65'), true)
    assert.equal(operation.status, 'queued')
    const status = await adapter.status()
    const files = await fs.readdir(status.folders.envio)
    assert.ok(files.includes(`${operation.accessKey}-nfe.xml`))
  } finally {
    await fs.rm(temp, { recursive: true, force: true })
  }
})

test('UniNFe reconciliation detects .err and pending situations without authorization', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'zenira-uninfe-'))
  try {
    const adapter = createAdapter({ userDataPath: temp })
    const status = await adapter.status()
    await fs.writeFile(
      path.join(status.folders.retorno, '00000000000000000000000000000000000000000000-nfe.err'),
      'Teste de erro local',
      { mode: 0o600 },
    )
    const operation = await adapter.reconcile('123e4567-e89b-42d3-a456-426614174001')
    assert.equal(operation, null)

    const prepared = buildUnsignedNfceXml({
      issuer: {
        cnpj: '11222333000181',
        legalName: 'Mercado',
        tradeName: 'Mercado',
        stateRegistration: '123',
        street: 'Rua',
        number: '1',
        neighborhood: 'Centro',
        city: 'Acailandia',
        uf: 'MA',
        postalCode: '65930000',
        municipalityCode: '2100055',
      },
      configuration: { environment: 'homologacao', crt: 1, series: 1, number: 12 },
      sale: {
        number: 'V-12',
        total: 10,
        discount: 0,
        items: [{
          product_id: 'p',
          name: 'Produto',
          quantity: 1,
          unit_price: 10,
          total: 10,
          product: { unit: 'UN', product_nfe_sales_profiles: {
            ncm: '22021000', cfop: '5102', origin: '0',
            icms: { csosn: '102' }, pis: { cst: '07' }, cofins: { cst: '07' },
          } },
        }],
        payments: [{ method: 'cash', amount: 10 }],
      },
    })

    const documentId = '123e4567-e89b-42d3-a456-426614174002'
    const queued = await adapter.submitXml({
      documentId,
      model: '65',
      nfe: prepared.nfe,
      environment: 'homologacao',
      series: 1,
      number: 12,
      cnpj: prepared.cnpj,
    })
    await fs.writeFile(
      path.join(status.folders.retorno, `${queued.accessKey}-nfe.err`),
      'Falha simulada do UniNFe',
      { mode: 0o600 },
    )
    const reconciled = await adapter.reconcile(documentId)
    assert.equal(reconciled.success, false)
    assert.equal(reconciled.status, 'unknown')
    assert.equal(reconciled.numberMayHaveBeenConsumed, true)
    assert.match(reconciled.message, /Consulte novamente antes de retransmitir/)
  } finally {
    await fs.rm(temp, { recursive: true, force: true })
  }
})

test('possible situation authorization remains pending until nfeProc exists', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'zenira-uninfe-'))
  try {
    const adapter = createAdapter({ userDataPath: temp })
    const prepared = buildUnsignedNfceXml({
      issuer: {
        cnpj: '11222333000181', legalName: 'Mercado', tradeName: 'Mercado',
        stateRegistration: '123', street: 'Rua', number: '1',
        neighborhood: 'Centro', city: 'Acailandia', uf: 'MA',
        postalCode: '65930000', municipalityCode: '2100055',
      },
      configuration: { environment: 'homologacao', crt: 1, series: 1, number: 13 },
      sale: {
        number: 'V-13', total: 10, discount: 0,
        items: [{ product_id: 'p', name: 'Produto', quantity: 1, unit_price: 10, total: 10,
          product: { unit: 'UN', product_nfe_sales_profiles: {
            ncm: '22021000', cfop: '5102', origin: '0',
            icms: { csosn: '102' }, pis: { cst: '07' }, cofins: { cst: '07' },
          } } }],
        payments: [{ method: 'cash', amount: 10 }],
      },
    })
    const documentId = '123e4567-e89b-42d3-a456-426614174003'
    const queued = await adapter.submitXml({
      documentId, model: '65', nfe: prepared.nfe, environment: 'homologacao',
      series: 1, number: 13, cnpj: prepared.cnpj,
    })
    const status = await adapter.status()
    await adapter.requestSituation({
      documentId,
      accessKey: queued.accessKey,
      model: '65',
    })
    await fs.writeFile(
      path.join(status.folders.retorno, `${queued.accessKey}-sit.xml`),
      '<retConsSitNFe><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo><nProt>123456789012345</nProt></retConsSitNFe>',
      { mode: 0o600 },
    )
    const reconciled = await adapter.reconcile(documentId)
    assert.equal(reconciled.status, 'pending')
    assert.equal(reconciled.success, false)
  } finally {
    await fs.rm(temp, { recursive: true, force: true })
  }
})
