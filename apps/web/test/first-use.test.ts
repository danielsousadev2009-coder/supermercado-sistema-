import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  authErrorMessage,
  productPriceError,
  productSaveErrorMessage,
} from '../src/first-use.ts'

const app = fs.readFileSync(
  path.resolve(import.meta.dirname, '../src/App.tsx'),
  'utf8',
)

test('erro de e-mail ja cadastrado vira orientacao em portugues', () => {
  assert.match(authErrorMessage('User already registered'), /já tem uma conta/)
  assert.match(authErrorMessage('Invalid login credentials'), /incorretos/)
  assert.match(authErrorMessage('Email not confirmed'), /não foi confirmado/)
  assert.equal(authErrorMessage('erro qualquer'), 'erro qualquer')
})

test('produto sem preco de venda nao salva em silencio', () => {
  assert.match(productPriceError('1.00', '0'), /preço de venda/)
  assert.match(productPriceError('1.00', ''), /preço de venda/)
  assert.equal(productPriceError('1.00', '2.50'), '')
  assert.equal(productPriceError('0', '2.50'), '')
})

test('codigo de barras repetido vira mensagem compreensivel', () => {
  assert.match(
    productSaveErrorMessage('duplicate key value violates unique constraint'),
    /código de barras/,
  )
})

test('cadastro da loja salva a UF que a tela mostra e tem saida (logout)', () => {
  // a UF exibida (resolveUf) e a enviada ao banco, nunca vazia
  assert.match(app, /p_state_code: resolveUf\(form\.stateCode\)\.uf/)
  assert.match(app, /Sair desta conta/)
})

test('estados vazios de primeira utilizacao orientam o proximo passo', () => {
  assert.match(app, /Nenhum produto cadastrado ainda/)
  assert.match(app, /Cadastre o primeiro produto/)
  assert.match(app, /Nenhuma compra registrada ainda/)
})

test('clique no perfil nao desloga sem confirmar', () => {
  assert.match(app, /confirm\('Sair do sistema\?'\)/)
})
