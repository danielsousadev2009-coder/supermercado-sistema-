import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  friendlyDbErrorMessage, parseProductRemovalResult,
  productRemovalConfirmMessage, productRemovalSuccessMessage,
} from '../src/product-removal.ts'

test('resultado da RPC: excluído, inativado ou já inativo', () => {
  assert.equal(parseProductRemovalResult([{ action: 'deleted' }]), 'deleted')
  assert.equal(parseProductRemovalResult([{ action: 'inactivated' }]), 'inactivated')
  assert.equal(parseProductRemovalResult([{ action: 'already_inactive' }]), 'already_inactive')
  assert.equal(parseProductRemovalResult([]), null)
  assert.equal(parseProductRemovalResult(null), null)
  assert.equal(parseProductRemovalResult([{ action: 'outra' }]), null)
})

test('confirmação explica inativar com histórico antes de clicar', () => {
  const active = productRemovalConfirmMessage('Coca-Cola 2L', 'active')
  assert.match(active, /inativado/)
  assert.match(active, /histórico continua guardado/)
  assert.match(productRemovalConfirmMessage('Coca-Cola 2L', 'inactive'), /continua inativo/)
})

test('sucesso diz o que aconteceu em pt-BR simples', () => {
  assert.match(productRemovalSuccessMessage('Coca-Cola 2L', 'deleted'), /excluído/)
  assert.match(productRemovalSuccessMessage('Coca-Cola 2L', 'inactivated'), /foi inativado: saiu do PDV/)
  assert.match(productRemovalSuccessMessage('Coca-Cola 2L', 'already_inactive'), /já estava inativo/)
})

test('erro cru de FK nunca aparece na tela', () => {
  const raw = {
    code: '23503',
    message: 'update or delete on table "products" violates foreign key constraint "purchase_items_store_id_product_id_fkey" on table "purchase_items"',
  }
  const friendly = friendlyDbErrorMessage(raw, 'fallback')
  assert.doesNotMatch(friendly, /purchase_items|foreign key|constraint|products/)
  assert.match(friendly, /histórico/)
})

test('RLS e permissão viram explicação de conta do proprietário', () => {
  assert.match(
    friendlyDbErrorMessage({ code: '42501', message: 'permission denied for table products' }, 'x'),
    /proprietário ou de um gerente/,
  )
  assert.match(
    friendlyDbErrorMessage({ message: 'new row violates row-level security policy for table "suppliers"' }, 'x'),
    /Sem permissão/,
  )
})

test('migration pendente e rede têm mensagem própria; resto usa fallback', () => {
  assert.match(
    friendlyDbErrorMessage({ code: 'PGRST202', message: 'Could not find the function public.remove_product' }, 'x'),
    /migration/,
  )
  assert.match(friendlyDbErrorMessage({ message: 'Failed to fetch' }, 'x'), /Sem conexão/)
  assert.equal(friendlyDbErrorMessage({ message: 'boom interno' }, 'Tente de novo.'), 'Tente de novo.')
  assert.equal(friendlyDbErrorMessage(null, 'Tente de novo.'), 'Tente de novo.')
})

test('tela de produtos usa a RPC e não apaga direto nem mostra erro cru', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const products = app.slice(app.indexOf('function Products('), app.indexOf('type NfeProfileForm'))
  assert.match(products, /rpc\('remove_product'/)
  assert.equal(products.includes("from('products').delete()"), false)
  assert.equal(products.includes('setError(requestError.message)'), false)
})

test('migration decide no banco: histórico inativa, sem vínculo exclui', () => {
  const sql = readFileSync(
    new URL('../../../supabase/migrations/202612260017_exclusao_produto.sql', import.meta.url),
    'utf8',
  )
  for (const table of ['sale_items', 'purchase_items', 'stock_movements', 'incoming_nfe_items']) {
    assert.match(sql, new RegExp(`from public\\.${table}`))
  }
  assert.match(sql, /set status = 'inactive'/)
  assert.match(sql, /delete from public\.products/)
  assert.match(sql, /role in \('owner', 'manager'\)/)
  assert.match(sql, /grant execute on function public\.remove_product\(uuid\) to authenticated/)
})
