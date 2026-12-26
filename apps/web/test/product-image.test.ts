import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PRODUCT_IMAGE_BUCKET,
  productImagePath,
  productImagePathFromUrl,
  productInitials,
  productPlaceholderColors,
  validateProductImageFile,
} from '../src/product-image.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const app = fs.readFileSync(path.join(here, '..', 'src', 'App.tsx'), 'utf8')
const css = fs.readFileSync(path.join(here, '..', 'src', 'App.css'), 'utf8')
const migration = fs.readFileSync(
  path.join(here, '..', '..', '..', 'supabase', 'migrations', '202612260013_imagens_produtos.sql'),
  'utf8',
)

test('placeholder usa iniciais do produto, com acento tratado', () => {
  assert.equal(productInitials('Arroz branco tipo 1 5kg'), 'AB')
  assert.equal(productInitials('Açúcar cristal'), 'AC')
  assert.equal(productInitials('Leite'), 'LE')
  assert.equal(productInitials('123'), '?')
  assert.equal(productInitials(''), '?')
})

test('cor do placeholder é estável por categoria', () => {
  assert.deepEqual(
    productPlaceholderColors('Mercearia'),
    productPlaceholderColors('Mercearia'),
  )
  assert.notDeepEqual(
    productPlaceholderColors('Mercearia'),
    productPlaceholderColors('Bebidas'),
  )
})

test('upload valida tipo e tamanho antes de subir', () => {
  assert.equal(validateProductImageFile({ type: 'image/png', size: 1000 }), null)
  assert.match(validateProductImageFile({ type: 'application/pdf', size: 1000 }) || '', /JPG/)
  assert.match(validateProductImageFile({ type: 'image/jpeg', size: 3 * 1024 * 1024 }) || '', /2 MB/)
  assert.match(validateProductImageFile({ type: 'image/jpeg', size: 0 }) || '', /vazio/)
})

test('caminho no bucket fica na pasta da loja e volta da URL pública', () => {
  const pathInBucket = productImagePath('loja-1', 'prod-9', 'image/webp')
  assert.equal(pathInBucket, 'loja-1/prod-9.webp')
  const url = `https://exemplo.supabase.co/storage/v1/object/public/${PRODUCT_IMAGE_BUCKET}/${pathInBucket}?v=123`
  assert.equal(productImagePathFromUrl(url), pathInBucket)
  assert.equal(productImagePathFromUrl('https://outro.com/foto.png'), null)
  assert.equal(productImagePathFromUrl(null), null)
})

test('bucket público de leitura, escrita só da loja, limite de imagem', () => {
  assert.match(migration, /'product-images'/)
  assert.match(migration, /2097152/)
  assert.match(migration, /image\/jpeg/)
  assert.match(migration, /anyone reads product images/)
  assert.match(migration, /store managers upload product images/)
  assert.match(migration, /\(storage\.foldername\(name\)\)\[1\] = m\.store_id::text/)
})

test('cadastro tem enviar/trocar/remover foto e PDV mostra grade com imagem', () => {
  assert.match(app, /Foto do produto \(aparece no PDV\)/)
  assert.match(app, /Trocar foto/)
  assert.match(app, /Remover foto/)
  assert.match(app, /PRODUCT_IMAGE_BUCKET/)
  assert.match(app, /loading="lazy"/)
  assert.match(app, /productInitials\(name\)/)
  assert.match(css, /\.pdv-product-list\{display:grid/)
  assert.match(css, /\.product-thumbnail\.large/)
})
