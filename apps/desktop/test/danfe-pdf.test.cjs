const test = require('node:test')
const assert = require('node:assert/strict')
const zlib = require('node:zlib')
const http = require('node:http')
const { generateDanfePdf } = require('../src/fiscal.cjs')
const fiscal = require('../src/fiscal.cjs')
const { createBridgeServer } = require('../src/bridge-server.cjs')
const { isAllowedBridgeRoute } = require('../src/bridge-routes.cjs')

const ACCESS_KEY = '35261212345678000195550010000001231000001234'
const STORE_CNPJ = '12345678000195'

const PROC_NFE = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
<NFe><infNFe Id="NFe${ACCESS_KEY}" versao="4.00">
<ide><cUF>21</cUF><cNF>00000123</cNF><natOp>Venda de mercadoria</natOp><mod>55</mod><serie>1</serie><nNF>123</nNF><dhEmi>2026-12-20T10:00:00-03:00</dhEmi><tpNF>1</tpNF><idDest>1</idDest><cMunFG>2111300</cMunFG><tpImp>1</tpImp><tpEmis>1</tpEmis><cDV>4</cDV><tpAmb>1</tpAmb><finNFe>1</finNFe><indFinal>0</indFinal><indPres>1</indPres></ide>
<emit><CNPJ>98765432000110</CNPJ><xNome>Distribuidora Alimentos SA</xNome><enderEmit><xLgr>Rua das Flores</xLgr><nro>100</nro><xBairro>Centro</xBairro><cMun>2111300</cMun><xMun>Sao Luis</xMun><UF>MA</UF><CEP>65000000</CEP></enderEmit><IE>123456789</IE><CRT>3</CRT></emit>
<dest><CNPJ>${STORE_CNPJ}</CNPJ><xNome>Zenira Supermercado</xNome><enderDest><xLgr>Avenida Principal</xLgr><nro>200</nro><xBairro>Comercio</xBairro><cMun>2111300</cMun><xMun>Sao Luis</xMun><UF>MA</UF><CEP>65001000</CEP></enderDest><indIEDest>1</indIEDest><IE>987654321</IE></dest>
<det nItem="1"><prod><cProd>ARZ5</cProd><cEAN>7891234567890</cEAN><xProd>Arroz branco 5kg</xProd><NCM>10063021</NCM><CEST>1701000</CEST><CFOP>5102</CFOP><uCom>UN</uCom><qCom>10.0000</qCom><vUnCom>18.5000000000</vUnCom><vProd>185.00</vProd><cEANTrib>7891234567890</cEANTrib><uTrib>UN</uTrib><qTrib>10.0000</qTrib><vUnTrib>18.5000000000</vUnTrib></prod>
<imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><modBC>3</modBC><vBC>185.00</vBC><pICMS>12.0000</pICMS><vICMS>22.20</vICMS></ICMS00></ICMS>
<PIS><PISAliq><CST>01</CST><vBC>185.00</vBC><pPIS>1.6500</pPIS><vPIS>3.05</vPIS></PISAliq></PIS>
<COFINS><COFINSAliq><CST>01</CST><vBC>185.00</vBC><pCOFINS>7.6000</pCOFINS><vCOFINS>14.06</vCOFINS></COFINSAliq></COFINS></imposto></det>
<total><ICMSTot><vBC>185.00</vBC><vICMS>22.20</vICMS><vICMSDeson>0.00</vICMSDeson><vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet><vProd>185.00</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol><vPIS>3.05</vPIS><vCOFINS>14.06</vCOFINS><vOutro>0.00</vOutro><vNF>185.00</vNF></ICMSTot></total>
<transp><modFrete>0</modFrete><transporta><CNPJ>11111111000111</CNPJ><xNome>Transportes Rapidos LTDA</xNome></transporta><vol><qVol>10</qVol><esp>Pacote</esp><pesoL>50.000</pesoL><pesoB>51.000</pesoB></vol></transp>
<cobr><dup><nDup>001</nDup><dVenc>2027-01-19</dVenc><vDup>185.00</vDup></dup></cobr>
<infAdic><infCpl>Pedido de compra 42 da loja</infCpl></infAdic>
</infNFe></NFe>
<protNFe><infProt><tpAmb>1</tpAmb><chNFe>${ACCESS_KEY}</chNFe><dhRecbto>2026-12-20T10:01:00-03:00</dhRecbto><nProt>121260000000001</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>
</nfeProc>`

const RES_NFE = `<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">
<chNFe>${ACCESS_KEY}</chNFe><CNPJ>98765432000110</CNPJ><xNome>Distribuidora Alimentos SA</xNome>
<dhEmi>2026-12-20T10:00:00-03:00</dhEmi><vNF>185.00</vNF><cSitNFe>1</cSitNFe></resNFe>`

// Extrai o texto dos streams do PDF (strings hexadecimais dos operadores TJ).
function pdfText(buffer) {
  const raw = buffer.toString('latin1')
  let content = ''
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try { content += zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1') } catch { /* stream não comprimido */ }
  }
  let text = ''
  for (const match of content.matchAll(/<([0-9A-Fa-f]+)>/g)) {
    text += Buffer.from(match[1], 'hex').toString('latin1')
  }
  return text
}

test('DANFE modelo 55 em PDF a partir do XML de entrada, fiel aos dados da nota', async () => {
  const result = await generateDanfePdf({ xml: PROC_NFE, accessKey: ACCESS_KEY })
  assert.equal(result.success, true)
  assert.equal(result.accessKey, ACCESS_KEY)
  assert.equal(result.model, '55')
  const pdf = Buffer.from(result.danfeBase64, 'base64')
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF')
  const text = pdfText(pdf)
  assert.match(text, /DANFE/)
  assert.match(text, /Distribuidora Alimentos SA/)
  assert.match(text, /Zenira Supermercado/)
  assert.match(text, /Arroz branco 5kg/)
  assert.match(text, /185,00/)
  assert.match(text, /121260000000001/)
  assert.match(text.replace(/\s/g, ''), new RegExp(ACCESS_KEY))
})

test('nota só com resumo não gera DANFE e explica o próximo passo', async () => {
  const result = await generateDanfePdf({ xml: RES_NFE, accessKey: ACCESS_KEY })
  assert.equal(result.success, false)
  assert.equal(result.status, 'summary_only')
  assert.match(result.error, /ciência/)
})

test('sem XML não gera DANFE', async () => {
  for (const xml of ['', null, undefined]) {
    const result = await generateDanfePdf({ xml, accessKey: ACCESS_KEY })
    assert.equal(result.success, false)
    assert.equal(result.status, 'missing_xml')
  }
})

test('XML de outra chave não gera DANFE desta nota', async () => {
  const result = await generateDanfePdf({
    xml: PROC_NFE,
    accessKey: '35261212345678000195550010000009991000009999',
  })
  assert.equal(result.success, false)
  assert.equal(result.status, 'key_mismatch')
})

test('rota /fiscal/danfe exige token, está na allowlist e devolve o PDF', async t => {
  assert.equal(isAllowedBridgeRoute('POST', '/fiscal/danfe'), true)
  const token = 'd'.repeat(64)
  const state = { activeBridgePort: 0, scale: {} }
  const server = createBridgeServer({
    token,
    allowedOrigins: [],
    deps: { fiscal, logger: { log() {}, error() {} } },
    state,
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  state.activeBridgePort = server.address().port
  t.after(() => new Promise(resolve => server.close(resolve)))
  const port = server.address().port
  const post = (body, bridgeToken) => new Promise((resolve, reject) => {
    const payload = JSON.stringify(body)
    const req = http.request({
      host: '127.0.0.1', port, path: '/fiscal/danfe', method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        'X-Supermarket-Bridge-Token': bridgeToken,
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

  const semToken = await post({ xml: PROC_NFE, accessKey: ACCESS_KEY }, 'token-errado')
  assert.equal(semToken.status, 401)

  const resumo = await post({ xml: RES_NFE, accessKey: ACCESS_KEY }, token)
  assert.equal(resumo.status, 400)
  assert.equal(resumo.body.status, 'summary_only')

  const ok = await post({ xml: PROC_NFE, accessKey: ACCESS_KEY }, token)
  assert.equal(ok.status, 200)
  assert.equal(ok.body.success, true)
  assert.equal(Buffer.from(ok.body.danfeBase64, 'base64').subarray(0, 4).toString(), '%PDF')
})
