import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const app = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'App.tsx'),
  'utf8',
)

test('C3: Compras, Fornecedores e Financeiro estão no menu', () => {
  assert.match(app, /\{ label: 'Compras', icon: ShoppingCart \}/)
  assert.match(app, /\{ label: 'Fornecedores', icon: Building2 \}/)
  assert.match(app, /\{ label: 'Financeiro', icon: Wallet \}/)
  // Operador continua sem acesso a essas telas.
  assert.match(app, /\['Vendas', 'Controle de Caixa', 'Produtos', 'Estoque', 'Equipamentos'\]/)
})

test('Fase 2: tela de Compras busca notas DF-e e confirma entrada', () => {
  assert.match(app, /Buscar notas na SEFAZ/)
  assert.match(app, /\/fiscal\/nfe\/distribute/)
  assert.match(app, /\/fiscal\/nfe\/manifest/)
  assert.match(app, /store_incoming_nfe_distribution/)
  assert.match(app, /confirm_incoming_nfe_entry/)
  assert.match(app, /Dar ciência e baixar XML completo/)
  assert.match(app, /Confirmar entrada em estoque/)
  assert.match(app, /Cadastrar produto novo da nota/)
  assert.match(app, /aguardando confirmação do contador/)
  assert.match(app, /Compra sem nota não aparece/)
})

test('Fase 2: produção exige confirmação e busca periódica é espaçada', () => {
  assert.match(app, /Confirmo buscar e manifestar notas reais da loja em produção/)
  assert.match(app, /65 \* 60 \* 1000/)
})

test('DANFE em PDF junto da nota recebida, com impressão e XML', () => {
  assert.match(app, /Ver DANFE \(PDF\)/)
  assert.match(app, /Imprimir DANFE/)
  assert.match(app, /Baixar XML/)
  assert.match(app, /bridgeFetch\('\/fiscal\/danfe'/)
  assert.match(app, /full_xml_compressed/)
  assert.match(app, /DecompressionStream\('gzip'\)/)
  // Resumo sem XML: botões desabilitados com explicação.
  assert.match(app, /disabled=\{busy \|\| selectedNote\.document_schema !== 'procNFe'\}/)
  assert.match(app, /DANFE e XML ficam disponíveis depois de dar ciência/)
})
