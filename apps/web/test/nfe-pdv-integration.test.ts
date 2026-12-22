import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const appPath = path.resolve(process.cwd(), 'apps/web/src/App.tsx')
const app = fs.readFileSync(appPath, 'utf8')
const main = fs.readFileSync(path.resolve(process.cwd(), 'apps/desktop/src/main.cjs'), 'utf8')

test('PDV prepares NFC-e before beginning transmission and reconciles the UniNFe result', () => {
  assert.match(app, /\/fiscal\/nfce\/prepare/)
  assert.match(app, /\/fiscal\/nfce\/send/)
  assert.match(app, /\/fiscal\/nfce\/reconcile/)
  assert.match(app, /\/fiscal\/nfce\/recover/)
  assert.match(app, /\.eq\('environment', 'homologacao'\)/)
  assert.match(app, /className="nfce-recovery-panel"/)
  assert.match(app, /NFC-e em processamento pelo UniNFe/)
  assert.match(app, /Não retransmita/)
  assert.match(app, /void emitNfceForLastSale\(String\(data\)/)
})

test('fiscal emission blocks duplicate sale documents before reservation', () => {
  assert.match(app, /reserve_nfce_document/)
  assert.match(app, /begin_nfce_transmission/)
  assert.match(app, /pendingNfceDocuments\.some\(document => document\.sale_id === saleId\)/)
  assert.match(app, /pendingNfceDocuments\.length > 0/)
  assert.match(main, /validAccessKey,/)
  assert.match(main, /\/fiscal\/nfce\/recover/)
})

test('UniNFe preparation keeps A1 and CSC local', () => {
  assert.match(app, /\/uninfe\/prepare/)
  assert.match(app, /CSC guardado com segurança neste computador/)
  assert.match(app, /certificado A1/)
})
