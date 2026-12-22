const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { buildUnsignedNfceXml, createAdapter } = require('../src/uninfe-adapter.cjs')

function testSale(number) {
  return {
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
      number,
      naturezaOperacao: 'VENDA AO CONSUMIDOR',
    },
    sale: {
      number: `V-${number}`,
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
}

async function prepare(adapter, documentId, number) {
  const built = buildUnsignedNfceXml(testSale(number))
  const operation = await adapter.prepareXml({
    documentId,
    model: '65',
    xml: built.xml,
    environment: 'homologacao',
    series: built.series,
    number: built.number,
    cnpj: built.cnpj,
  })
  return { built, operation }
}

async function send(adapter, documentId, number) {
  const { built, operation } = await prepare(adapter, documentId, number)
  await adapter.sendPrepared(documentId)
  return { built, operation }
}

async function withAdapter(callback) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'zenira-nfce-recovery-'))
  try {
    await callback(temp)
  } finally {
    await fs.rm(temp, { recursive: true, force: true })
  }
}

test('recovers an authorized NFC-e from the same access key and processed XML', async () => {
  await withAdapter(async temp => {
    const adapter = createAdapter({ userDataPath: temp })
    const documentId = '123e4567-e89b-42d3-a456-426614174101'
    const { built, operation } = await send(adapter, documentId, 41)
    const signedXml = built.xml.replace(
      '</NFe>',
      '<Signature></Signature><infNFeSupl><qrCode>https://sefaz.example/qrcode</qrCode></infNFeSupl></NFe>',
    )
    const folders = await adapter.status()
    await fs.writeFile(
      path.join(folders.folders.retorno, `${operation.accessKey}-procNFe.xml`),
      `<nfeProc>${signedXml}<protNFe><infProt><chNFe>${operation.accessKey}</chNFe><nProt>123456789012345</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>`,
      { mode: 0o600 },
    )

    const recovered = await adapter.reconcile(documentId)
    assert.equal(recovered.success, true)
    assert.equal(recovered.status, 'authorized')
    assert.equal(recovered.accessKey, operation.accessKey)
    assert.equal(recovered.protocol, '123456789012345')
    assert.match(recovered.authorizedXml, /<nfeProc>/)
  })
})

test('records an explicit SEFAZ rejection, not a generic UniNFe error', async () => {
  await withAdapter(async temp => {
    const adapter = createAdapter({ userDataPath: temp })
    const documentId = '123e4567-e89b-42d3-a456-426614174102'
    const { operation } = await send(adapter, documentId, 42)
    const folders = await adapter.status()
    await fs.writeFile(
      path.join(folders.folders.retorno, `${operation.accessKey}-nfe.err`),
      `<retEnviNFe><protNFe><infProt><cStat>539</cStat><xMotivo>Duplicidade</xMotivo></infProt></protNFe></retEnviNFe>`,
      { mode: 0o600 },
    )

    const recovered = await adapter.reconcile(documentId)
    assert.equal(recovered.success, false)
    assert.equal(recovered.status, 'rejected')
    assert.equal(recovered.sefazStatus, '539')
    assert.match(recovered.message, /Duplicidade/)
  })
})

test('a fresh not-found consultation supersedes an ambiguous earlier .err', async () => {
  await withAdapter(async temp => {
    const adapter = createAdapter({ userDataPath: temp })
    const documentId = '123e4567-e89b-42d3-a456-426614174103'
    const { operation } = await send(adapter, documentId, 43)
    const folders = await adapter.status()
    await fs.writeFile(
      path.join(folders.folders.retorno, `${operation.accessKey}-nfe.err`),
      'Falha local sem resultado SEFAZ',
      { mode: 0o600 },
    )

    await adapter.requestSituation({
      documentId,
      accessKey: operation.accessKey,
      model: '65',
    })
    await fs.writeFile(
      path.join(folders.folders.retorno, `${operation.accessKey}-sit.xml`),
      '<retConsSitNFe><cStat>217</cStat><xMotivo>NF-e não consta na base da SEFAZ</xMotivo></retConsSitNFe>',
      { mode: 0o600 },
    )

    const recovered = await adapter.reconcile(documentId)
    assert.equal(recovered.success, false)
    assert.equal(recovered.status, 'not_transmitted')
    assert.equal(recovered.sefazStatus, '217')
    assert.match(recovered.message, /não consta/)
  })
})

test('builds the authorized XML from the signed NFC-e and consultation protocol', async () => {
  await withAdapter(async temp => {
    const adapter = createAdapter({ userDataPath: temp })
    const documentId = '123e4567-e89b-42d3-a456-426614174107'
    const { built, operation } = await send(adapter, documentId, 47)
    const folders = await adapter.status()
    const signedXml = built.xml.replace(
      '</NFe>',
      '<Signature><SignatureValue>signed</SignatureValue></Signature></NFe>',
    )
    await fs.writeFile(
      path.join(folders.folders.enviados, `${operation.accessKey}-nfe.xml`),
      signedXml,
      { mode: 0o600 },
    )
    await adapter.requestSituation({
      documentId,
      accessKey: operation.accessKey,
      model: '65',
    })
    await fs.writeFile(
      path.join(folders.folders.retorno, `${operation.accessKey}-sit.xml`),
      `<retConsSitNFe><cStat>100</cStat><protNFe><infProt><chNFe>${operation.accessKey}</chNFe><nProt>123456789012345</nProt><cStat>100</cStat></infProt></protNFe></retConsSitNFe>`,
      { mode: 0o600 },
    )

    const recovered = await adapter.reconcile(documentId)
    assert.equal(recovered.success, true)
    assert.equal(recovered.status, 'authorized')
    assert.equal(recovered.protocol, '123456789012345')
    assert.match(recovered.authorizedXml, /<nfeProc/)
    assert.match(recovered.authorizedXml, /<protNFe>/)
  })
})

test('no internet leaves the NFC-e unknown and retains the consumed-number warning', async () => {
  await withAdapter(async temp => {
    const adapter = createAdapter({ userDataPath: temp })
    const documentId = '123e4567-e89b-42d3-a456-426614174104'
    const { operation } = await send(adapter, documentId, 44)
    const folders = await adapter.status()
    await adapter.requestSituation({
      documentId,
      accessKey: operation.accessKey,
      model: '65',
    })
    await fs.writeFile(
      path.join(folders.folders.retorno, `${operation.accessKey}-sit.err`),
      'Falha de conexão com a SEFAZ',
      { mode: 0o600 },
    )

    const recovered = await adapter.reconcile(documentId)
    assert.equal(recovered.success, false)
    assert.equal(recovered.status, 'unknown')
    assert.equal(recovered.numberMayHaveBeenConsumed, true)
    assert.match(recovered.message, /Consulte novamente/)
  })
})

test('a restarted adapter retains the key needed to recover an interrupted send', async () => {
  await withAdapter(async temp => {
    const documentId = '123e4567-e89b-42d3-a456-426614174105'
    const adapterBeforeClose = createAdapter({ userDataPath: temp })
    const { operation } = await send(adapterBeforeClose, documentId, 45)

    const adapterAfterRestart = createAdapter({ userDataPath: temp })
    const recoveredBeforeQuery = await adapterAfterRestart.reconcile(documentId)
    assert.equal(recoveredBeforeQuery.status, 'pending')
    assert.equal(recoveredBeforeQuery.accessKey, operation.accessKey)

    await adapterAfterRestart.requestSituation({
      documentId,
      accessKey: recoveredBeforeQuery.accessKey,
      model: '65',
    })
    const folders = await adapterAfterRestart.status()
    const queryXml = await fs.readFile(
      path.join(folders.folders.envio, `${operation.accessKey}-ped-sit.xml`),
      'utf8',
    )
    assert.match(queryXml, new RegExp(`<chNFe>${operation.accessKey}</chNFe>`))
  })
})

test('reuses the original prepared XML and refuses to enqueue it twice', async () => {
  await withAdapter(async temp => {
    const adapter = createAdapter({ userDataPath: temp })
    const documentId = '123e4567-e89b-42d3-a456-426614174106'
    const { built, operation } = await prepare(adapter, documentId, 46)
    const regeneratedXml = built.xml.replace('Mercado de Teste', 'Nome atualizado')
    const resumed = await adapter.prepareXml({
      documentId,
      model: '65',
      xml: regeneratedXml,
      environment: 'homologacao',
      series: built.series,
      number: built.number,
      cnpj: built.cnpj,
    })

    assert.equal(resumed.accessKey, operation.accessKey)
    assert.equal(resumed.unsignedXml, built.xml)
    await adapter.sendPrepared(documentId)
    await assert.rejects(
      adapter.sendPrepared(documentId),
      /já iniciou o envio ou está em recuperação/,
    )
  })
})
