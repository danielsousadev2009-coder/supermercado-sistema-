import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  createSaleEmissionQueue, resolveEmitOptOut, shouldApplyNfceResult,
} from '../src/pdv-nfce-queue.ts'
import { fetchAllPages } from '../src/pagination.ts'
import {
  confirmEntryBlockReason, manifestationConfirmMessage,
} from '../src/dfe-guards.ts'
import { createAttemptKeyTracker } from '../src/operation-idempotency.ts'

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')

test('bug 1: 2ª venda durante a emissão da 1ª entra na fila e emite depois', async () => {
  const queue = createSaleEmissionQueue()
  const order: string[] = []
  let releaseFirst!: () => void
  const first = queue.enqueue('venda-1', async () => {
    order.push('inicio-1')
    await new Promise<void>(resolve => { releaseFirst = resolve })
    order.push('fim-1')
  })
  const second = queue.enqueue('venda-2', async () => {
    order.push('inicio-2')
    order.push('fim-2')
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(queue.pendingCount(), 2)
  assert.equal(queue.isQueuedOrRunning('venda-2'), true)
  releaseFirst()
  await Promise.all([first, second])
  assert.deepEqual(order, ['inicio-1', 'fim-1', 'inicio-2', 'fim-2'])
  assert.equal(queue.pendingCount(), 0)
})

test('bug 1: repetir a mesma venda não duplica e falha não trava a fila', async () => {
  const queue = createSaleEmissionQueue()
  let runs = 0
  const task = async () => { runs += 1; throw new Error('SEFAZ fora') }
  const a = queue.enqueue('venda-1', task)
  const b = queue.enqueue('venda-1', task)
  assert.equal(a, b)
  await assert.rejects(a)
  assert.equal(runs, 1)
  let secondRan = false
  await queue.enqueue('venda-2', async () => { secondRan = true })
  assert.equal(secondRan, true)
})

test('bug 1: resultado só marca a venda em destaque', () => {
  assert.equal(shouldApplyNfceResult('venda-2', 'venda-1'), false)
  assert.equal(shouldApplyNfceResult('venda-2', 'venda-2'), true)
  assert.equal(shouldApplyNfceResult('', 'venda-1'), false)
})

test('bug 4: Emitir última venda emite no 1º clique mesmo com opção desmarcada', () => {
  assert.equal(resolveEmitOptOut({ forceEmit: true, emitOnFinalize: false }), false)
  assert.equal(resolveEmitOptOut({ forceEmit: false, emitOnFinalize: false }), true)
  assert.equal(resolveEmitOptOut({ emitOnFinalize: true }), false)
  assert.match(app, /emitNfceForSale\(lastSaleId, \{ forceEmit: true \}\)/)
})

test('bug 2: fetchAllPages passa de 1000 linhas sem truncar', async () => {
  const total = 2500
  const rows = Array.from({ length: total }, (_, index) => ({ id: index }))
  const ranges: Array<[number, number]> = []
  const { data, error } = await fetchAllPages(async (from, to) => {
    ranges.push([from, to])
    return { data: rows.slice(from, to + 1), error: null }
  })
  assert.equal(error, null)
  assert.equal(data.length, total)
  assert.deepEqual(ranges, [[0, 999], [1000, 1999], [2000, 2999]])
})

test('bug 2: DF-e pagina vínculos, fornecedores e itens', () => {
  assert.match(app, /fetchAllPages<\{ supplier_id: string; supplier_code: string; product_id: string \}>/)
  assert.match(app, /from\('supplier_product_links'\)[\s\S]{0,200}\.range\(from, to\)/)
  assert.match(app, /fetchAllPages<IncomingItem>/)
  assert.match(app, /from\('incoming_nfe_items'\)[\s\S]{0,400}\.range\(from, to\)/)
})

test('bug 6: confirmar entrada sem itens ou sem procNFe é bloqueado', () => {
  assert.match(
    confirmEntryBlockReason({ documentSchema: 'procNFe', situation: '1', itemCount: 0 }) || '',
    /não tem itens/,
  )
  assert.match(
    confirmEntryBlockReason({ documentSchema: 'resNFe', situation: '1', itemCount: 3 }) || '',
    /resumo/,
  )
  assert.match(
    confirmEntryBlockReason({ documentSchema: 'procNFe', situation: '3', itemCount: 3 }) || '',
    /cancelada/,
  )
  assert.equal(
    confirmEntryBlockReason({ documentSchema: 'procNFe', situation: '1', itemCount: 3 }),
    null,
  )
  assert.match(app, /confirmEntryBlockReason\(/)
})

test('bug 6: manifestação pede confirmação com nome e valor', () => {
  const message = manifestationConfirmMessage({
    type: 'confirmacao', issuerName: 'Distribuidora Exemplo', number: '123', total: 456.7,
  })
  assert.match(message, /irreversível/)
  assert.match(message, /Distribuidora Exemplo/)
  assert.match(message, /nota 123/)
  assert.match(message, /456,70/)
  assert.match(app, /window\.confirm\(manifestationConfirmMessage\(/)
})

test('bug 3: mesma tentativa reusa a chave; dado mudado gera outra', () => {
  let counter = 0
  const tracker = createAttemptKeyTracker(() => `chave-${++counter}`)
  assert.equal(tracker.keyFor('compra-a'), 'chave-1')
  assert.equal(tracker.keyFor('compra-a'), 'chave-1')
  assert.equal(tracker.keyFor('compra-b'), 'chave-2')
  tracker.clear()
  assert.equal(tracker.keyFor('compra-b'), 'chave-3')
})
