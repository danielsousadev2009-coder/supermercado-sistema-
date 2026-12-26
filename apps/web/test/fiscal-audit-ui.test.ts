import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const app = fs.readFileSync(
  path.resolve(import.meta.dirname, '../src/App.tsx'),
  'utf8',
)
const fiscalPage = app.slice(app.indexOf('function FiscalPage'))

test('numeração da tela é por ambiente, sem ler o contador legado', () => {
  assert.match(fiscalPage, /numberingByEnvironment\(fiscal\)/)
  assert.doesNotMatch(fiscalPage, /setNfceSeries\(String\(fiscal\?\.nfce_series/)
  assert.doesNotMatch(fiscalPage, /setNfceNextNumber\(String\(fiscal\?\.nfce_next_number/)
  // Trocar de ambiente recarrega o contador salvo daquele ambiente.
  assert.match(fiscalPage, /function changeNfceEnvironment/)
  assert.match(fiscalPage, /nfceNumberingSaved\[environment\]/)
  // Aviso visível para conferir com o contador.
  assert.match(fiscalPage, /Confira série e próximo número de \{nfceEnvironment\} com o contador/)
})

test('bloquear não envia série/número; habilitar confirma mudança grande', () => {
  assert.match(fiscalPage, /activationNumberingPayload\(\{/)
  assert.doesNotMatch(fiscalPage, /p_series: Number\(nfceSeries\)/)
  assert.match(fiscalPage, /numberingChangeNeedsConfirmation\(typedNumbering, savedNumbering\)/)
})

test('form da etapa 1 é isolado: Enter na etapa 3 não salva configuração', () => {
  assert.doesNotMatch(fiscalPage, /<form className="panel fiscal-panel" onSubmit=\{saveNfe\}>/)
  const formStart = fiscalPage.indexOf('<form onSubmit={saveNfe}')
  const formEnd = fiscalPage.indexOf('</form>', formStart)
  const nfceSection = fiscalPage.indexOf('nfce-csc-section')
  assert.ok(formStart > 0 && formEnd > formStart && nfceSection > formEnd)
})

test('prontidão usa valores salvos e Emitir fica desabilitado sem checklist verde', () => {
  assert.match(fiscalPage, /function currentNfceReadiness\(\)/)
  assert.match(fiscalPage, /ibgeCode: savedFiscalConfig\?\.ibgeCode/)
  assert.match(fiscalPage, /disabled=\{emittingNfce \|\| !selectedTestSaleId \|\| !nfceReady\}/)
  assert.match(fiscalPage, /nfceUnsavedChanges\(\)/)
})

test('teste de conexão é invalidado ao trocar ambiente, UF ou certificado', () => {
  const resets = fiscalPage.match(/setNfceConnectionTested\(false\)/g) || []
  assert.ok(resets.length >= 4, `resets: ${resets.length}`)
})

test('CSC é salvo/consultado/removido por ambiente, com aviso de legado', () => {
  assert.match(fiscalPage, /saveNfceCscLocal\(bridgeFetch, nfceCscId, nfceCsc, nfceEnvironment\)/)
  assert.match(fiscalPage, /body: JSON\.stringify\(\{ environment \}\)/)
  assert.match(fiscalPage, /nfceCscSharedLegacy/)
  assert.match(fiscalPage, /CSC antigo sem ambiente/)
})

test('pendentes sem limite e recuperação guiada na lista de documentos', () => {
  assert.match(fiscalPage, /in\('status', \['pending', 'transmitting'\]\)/)
  assert.match(fiscalPage, /mergeFiscalDocuments\(/)
  assert.match(fiscalPage, /Recuperar pendente/)
  assert.match(fiscalPage, /release_untransmitted_nfce_document/)
  assert.match(fiscalPage, /pendingRecoveryAction\(/)
})

test('emissão pré-valida, passa troco e nunca registra not_transmitted com XML', () => {
  const emitStart = fiscalPage.indexOf('async function emitNfceForSelectedSale')
  const reserve = fiscalPage.indexOf('reserve_nfce_document', emitStart)
  const prevalidate = fiscalPage.indexOf('validateSaleForNfce', emitStart)
  assert.ok(prevalidate > emitStart && prevalidate < reserve)
  assert.match(fiscalPage, /troco: prevalidation\.troco/)
  assert.match(fiscalPage, /classifyNfceRecordStatus\(result\)/)
  assert.match(fiscalPage, /bridgeAttempted \? 'transmitting' : 'not_transmitted'/)
  assert.match(fiscalPage, /nextNumberAfterReservation\(/)
})

test('feedback junto aos botões de habilitar/emitir e consumidor conferido', () => {
  assert.match(fiscalPage, /nfceActionFeedback/)
  assert.match(fiscalPage, /checkConsumerDocument\(nfceConsumerDocument\)/)
})
