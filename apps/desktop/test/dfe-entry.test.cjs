const test = require('node:test')
const assert = require('node:assert/strict')
const zlib = require('node:zlib')
const {
  validateDfeSyncRequest,
  validateManifestationRequest,
  classifyDistributionPage,
  dfeSyncDecision,
  parseResNFe,
  parseIncomingNfeXml,
  enrichDistributionItem,
  matchIncomingItem,
  taxProfilePrefillFromItem,
} = require('../src/dfe-entry.cjs')

const ACCESS_KEY = '35261212345678000195550010000001231000001234'
const STORE_CNPJ = '12345678000195'

const PROC_NFE = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
<NFe><infNFe Id="NFe${ACCESS_KEY}" versao="4.00">
<ide><cUF>21</cUF><mod>55</mod><serie>1</serie><nNF>123</nNF><dhEmi>2026-12-20T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>98765432000110</CNPJ><xNome>Distribuidora Alimentos SA</xNome></emit>
<dest><CNPJ>${STORE_CNPJ}</CNPJ><xNome>Zenira Supermercado</xNome></dest>
<det nItem="1"><prod><cProd>ARZ5</cProd><cEAN>7891234567890</cEAN><xProd>Arroz branco 5kg</xProd><NCM>10063021</NCM><CEST>1701000</CEST><CFOP>5102</CFOP><uCom>UN</uCom><qCom>10.0000</qCom><vUnCom>18.5000000000</vUnCom><vProd>185.00</vProd><cEANTrib>7891234567890</cEANTrib></prod>
<imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><modBC>3</modBC><pICMS>12.0000</pICMS></ICMS00></ICMS>
<PIS><PISAliq><CST>01</CST><pPIS>1.6500</pPIS></PISAliq></PIS>
<COFINS><COFINSAliq><CST>01</CST><pCOFINS>7.6000</pCOFINS></COFINSAliq></COFINS></imposto></det>
<det nItem="2"><prod><cProd>FEI1</cProd><cEAN>SEM GTIN</cEAN><xProd>Feijao carioca 1kg</xProd><NCM>07133319</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>20.0000</qCom><vUnCom>6.0000000000</vUnCom><vProd>120.00</vProd></prod>
<imposto><ICMS><ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102></ICMS></imposto></det>
<total><ICMSTot><vProd>305.00</vProd><vFrete>0.00</vFrete><vDesc>0.00</vDesc><vNF>305.00</vNF></ICMSTot></total>
<cobr><dup><nDup>001</nDup><dVenc>2027-01-19</dVenc><vDup>305.00</vDup></dup></cobr>
</infNFe></NFe>
<protNFe><infProt><chNFe>${ACCESS_KEY}</chNFe><nProt>121260000000001</nProt><cStat>100</cStat></infProt></protNFe>
</nfeProc>`

const RES_NFE = `<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">
<chNFe>${ACCESS_KEY}</chNFe><CNPJ>98765432000110</CNPJ><xNome>Distribuidora Alimentos SA</xNome>
<dhEmi>2026-12-20T10:00:00-03:00</dhEmi><vNF>305.00</vNF><cSitNFe>1</cSitNFe></resNFe>`

test('busca DF-e em produção exige confirmação explícita', () => {
  const blocked = validateDfeSyncRequest({ environment: 'producao', cnpj: STORE_CNPJ, uf: 'MA' })
  assert.equal(blocked.valid, false)
  assert.match(blocked.error, /confirmação explícita/)
  const ok = validateDfeSyncRequest({
    environment: 'producao', productionConfirmed: true, cnpj: STORE_CNPJ, uf: 'MA', ultNSU: '42',
  })
  assert.equal(ok.valid, true)
  assert.equal(ok.ultNSU, '000000000000042')
})

test('busca por chave valida 44 dígitos', () => {
  const ok = validateDfeSyncRequest({
    environment: 'homologacao', cnpj: STORE_CNPJ, uf: 'MA', mode: 'chave', accessKey: ACCESS_KEY,
  })
  assert.equal(ok.valid, true)
  assert.equal(validateDfeSyncRequest({
    environment: 'homologacao', cnpj: STORE_CNPJ, uf: 'MA', mode: 'chave', accessKey: '123',
  }).valid, false)
})

test('manifestação: ciência e confirmação; não realizada exige justificativa', () => {
  const ciencia = validateManifestationRequest({
    environment: 'homologacao', type: 'ciencia', accessKey: ACCESS_KEY, cnpj: STORE_CNPJ,
  })
  assert.equal(ciencia.valid, true)
  assert.equal(ciencia.tpEvento, '210210')
  const semJustificativa = validateManifestationRequest({
    environment: 'homologacao', type: 'naoRealizada', accessKey: ACCESS_KEY, cnpj: STORE_CNPJ,
  })
  assert.equal(semJustificativa.valid, false)
  const producaoSemConfirmacao = validateManifestationRequest({
    environment: 'producao', type: 'confirmacao', accessKey: ACCESS_KEY, cnpj: STORE_CNPJ,
  })
  assert.equal(producaoSemConfirmacao.valid, false)
})

test('cStat 137 impõe espera de 1 hora; 138 com páginas continua', () => {
  const empty = classifyDistributionPage({ itens: [], temMais: false })
  assert.equal(empty.cStat, '137')
  assert.equal(empty.cooldownMs, 60 * 60 * 1000)
  const page = classifyDistributionPage({ itens: [{ nsu: '1' }], temMais: true })
  assert.equal(page.cStat, '138')
  assert.equal(page.hasMore, true)

  const now = Date.parse('2026-12-25T12:00:00Z')
  const recent = dfeSyncDecision(
    { last_synced_at: '2026-12-25T11:30:00Z', has_more: false }, now)
  assert.equal(recent.allowed, false)
  assert.match(recent.message, /30 minuto/)
  assert.equal(dfeSyncDecision(
    { last_synced_at: '2026-12-25T11:30:00Z', has_more: true }, now).allowed, true)
  assert.equal(dfeSyncDecision(
    { last_synced_at: '2026-12-25T10:00:00Z', has_more: false }, now).allowed, true)
})

test('parser de resumo resNFe não inventa itens', () => {
  const parsed = parseResNFe(RES_NFE)
  assert.equal(parsed.accessKey, ACCESS_KEY)
  assert.equal(parsed.issuerName, 'Distribuidora Alimentos SA')
  assert.equal(parsed.total, 305)
  assert.equal(parsed.summaryOnly, true)
  assert.deepEqual(parsed.items, [])
})

test('parser de procNFe traz itens, impostos e parcelas preenchidos', () => {
  const parsed = parseIncomingNfeXml(PROC_NFE)
  assert.equal(parsed.accessKey, ACCESS_KEY)
  assert.equal(parsed.number, '123')
  assert.equal(parsed.recipientCnpj, STORE_CNPJ)
  assert.equal(parsed.total, 305)
  assert.equal(parsed.items.length, 2)
  const [arroz, feijao] = parsed.items
  assert.equal(arroz.ean, '7891234567890')
  assert.equal(arroz.quantity, 10)
  assert.equal(arroz.unitCost, 18.5)
  assert.equal(arroz.ncm, '10063021')
  assert.equal(arroz.cest, '1701000')
  assert.equal(arroz.tax.icms.cst, '00')
  assert.equal(arroz.tax.icms.aliquota, 12)
  assert.equal(arroz.tax.pis.aliquota, 1.65)
  assert.equal(feijao.ean, null)
  assert.equal(feijao.tax.icms.csosn, '102')
  assert.deepEqual(parsed.installments, [{ dueDate: '2027-01-19', amount: 305 }])
})

test('enrichDistributionItem descompacta docZip e interpreta', () => {
  const xmlComprimido = zlib.gzipSync(Buffer.from(PROC_NFE, 'utf8')).toString('base64')
  const enriched = enrichDistributionItem({ nsu: '7', schema: 'procNFe', xmlComprimido })
  assert.equal(enriched.parsed.items.length, 2)
  const broken = enrichDistributionItem({ nsu: '8', schema: 'procNFe', xmlComprimido: 'AAAA' })
  assert.equal(broken.parsed, null)
  assert.match(broken.parseError, /interpretar/)
})

test('casamento por EAN, por vínculo do fornecedor e ambiguidade', () => {
  const products = [
    { id: 'p1', barcode: '7891234567890' },
    { id: 'p2', barcode: null },
  ]
  assert.deepEqual(
    matchIncomingItem({ ean: '7891234567890', supplierCode: 'ARZ5' }, products, []),
    { status: 'matched', productId: 'p1', via: 'ean' })
  assert.deepEqual(
    matchIncomingItem({ ean: null, supplierCode: 'FEI1' }, products,
      [{ supplierCode: 'FEI1', productId: 'p2' }]),
    { status: 'matched', productId: 'p2', via: 'supplier_code' })
  assert.equal(
    matchIncomingItem({ ean: null, supplierCode: 'XXX' }, products, []).status, 'unmatched')
  assert.equal(
    matchIncomingItem({ ean: '7891234567890' },
      [...products, { id: 'p3', barcode: '7891234567890' }], []).status, 'ambiguous')
})

test('perfil pré-preenchido da nota nasce não confirmado (C10)', () => {
  const [arroz] = parseIncomingNfeXml(PROC_NFE).items
  const profile = taxProfilePrefillFromItem(arroz)
  assert.equal(profile.ncm, '10063021')
  assert.equal(profile.cest, '1701000')
  assert.equal(profile.cest_applicable, true)
  assert.equal(profile.cfop, null)
  assert.equal(profile.tax_confirmed_by, null)
  assert.equal(profile.tax_confirmed_at, null)
})

test('situação da nota vem do protocolo: autorizada, cancelada ou desconhecida', () => {
  assert.equal(parseIncomingNfeXml(PROC_NFE).situation, '1')
  assert.equal(
    parseIncomingNfeXml(PROC_NFE.replace('<cStat>100</cStat>', '<cStat>101</cStat>')).situation,
    '3',
  )
  assert.equal(
    parseIncomingNfeXml(PROC_NFE.replace(/<protNFe>[\s\S]*<\/protNFe>/, '')).situation,
    null,
  )
})
