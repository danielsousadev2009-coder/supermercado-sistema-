import assert from 'node:assert/strict'
import test from 'node:test'
import {
  activationNumberingPayload,
  classifyNfceRecordStatus,
  mergeFiscalDocuments,
  nextNumberAfterReservation,
  numberingByEnvironment,
  numberingChangeNeedsConfirmation,
  numberingForEnvironment,
  pendingRecoveryAction,
} from '../src/fiscal-nfce-numbering.ts'
import { validateSaleForNfce } from '../src/fiscal-sale-prevalidate.ts'

const fiscalRow = {
  nfce_environment: 'producao',
  nfce_series: 1,
  nfce_next_number: 23796,
  nfce_series_homologacao: 1,
  nfce_next_number_homologacao: 5,
  nfce_series_producao: 2,
  nfce_next_number_producao: 23796,
}

test('numeração é lida por ambiente, nunca do contador legado', () => {
  assert.deepEqual(numberingForEnvironment(fiscalRow, 'homologacao'),
    { series: 1, nextNumber: 5 })
  assert.deepEqual(numberingForEnvironment(fiscalRow, 'producao'),
    { series: 2, nextNumber: 23796 })
  assert.deepEqual(numberingByEnvironment(fiscalRow), {
    homologacao: { series: 1, nextNumber: 5 },
    producao: { series: 2, nextNumber: 23796 },
  })
})

test('banco sem colunas por ambiente: legado só vale para o ambiente dele', () => {
  const legacy = { nfce_environment: 'homologacao', nfce_series: 1, nfce_next_number: 900 }
  assert.deepEqual(numberingForEnvironment(legacy, 'homologacao'),
    { series: 1, nextNumber: 900 })
  // Produção NÃO herda o 900 da homologação.
  assert.deepEqual(numberingForEnvironment(legacy, 'producao'),
    { series: 1, nextNumber: 1 })
})

test('bloquear não altera numeração; habilitar sem mudança também não', () => {
  const saved = { series: 1, nextNumber: 5 }
  assert.deepEqual(
    activationNumberingPayload({ enabled: false, typed: { series: 9, nextNumber: 23796 }, saved }),
    { p_series: null, p_next_number: null },
  )
  assert.deepEqual(
    activationNumberingPayload({ enabled: true, typed: saved, saved }),
    { p_series: null, p_next_number: null },
  )
  assert.deepEqual(
    activationNumberingPayload({ enabled: true, typed: { series: 1, nextNumber: 6 }, saved }),
    { p_series: null, p_next_number: 6 },
  )
})

test('mudança grande ou número alto exige confirmação', () => {
  const saved = { series: 1, nextNumber: 5 }
  assert.equal(numberingChangeNeedsConfirmation({ series: 1, nextNumber: 6 }, saved), false)
  assert.equal(numberingChangeNeedsConfirmation({ series: 1, nextNumber: 23796 }, saved), true)
  assert.equal(numberingChangeNeedsConfirmation({ series: 2, nextNumber: 5 }, saved), true)
  assert.equal(numberingChangeNeedsConfirmation({ series: 1, nextNumber: 3 }, saved), true)
  assert.equal(numberingChangeNeedsConfirmation(saved, saved), false)
})

test('próximo número exibido após reciclagem continua o contador salvo', () => {
  assert.deepEqual(nextNumberAfterReservation(23796, 12),
    { displayNextNumber: 23796, recycled: true })
  assert.deepEqual(nextNumberAfterReservation(23796, 23796),
    { displayNextNumber: 23797, recycled: false })
})

test('pendentes antigos entram na lista mesmo fora dos 50 recentes', () => {
  const recent = Array.from({ length: 50 }, (_, index) => ({
    id: `doc-${index}`, status: 'authorized', access_key: 'k',
    created_at: `2026-12-25T10:${String(index).padStart(2, '0')}:00Z`,
  }))
  const pendingOld = {
    id: 'doc-pendente', status: 'transmitting', access_key: null,
    created_at: '2026-12-20T10:00:00Z',
  }
  const merged = mergeFiscalDocuments(recent, [pendingOld, recent[0]])
  assert.equal(merged.length, 51)
  assert.ok(merged.some(document => document.id === 'doc-pendente'))
})

test('recuperação guiada: consultar, liberar sem XML ou bloquear', () => {
  assert.equal(pendingRecoveryAction({
    status: 'transmitting', access_key: '4'.repeat(44), xml_signed: '<NFe/>',
  }), 'consult')
  assert.equal(pendingRecoveryAction({
    status: 'transmitting', access_key: null, xml_signed: null,
  }), 'release_untransmitted')
  assert.equal(pendingRecoveryAction({
    status: 'transmitting', access_key: '4'.repeat(44), xml_signed: null,
  }), 'blocked_key_without_xml')
  assert.equal(pendingRecoveryAction({
    status: 'authorized', access_key: '4'.repeat(44), xml_signed: '<NFe/>',
  }), 'none')
})

test('com XML/chave vinculados nunca registra not_transmitted', () => {
  assert.equal(classifyNfceRecordStatus({ status: 'not_transmitted', signedXml: '<NFe/>' }),
    'transmitting')
  assert.equal(classifyNfceRecordStatus({ status: 'not_transmitted', accessKey: '4'.repeat(44) }),
    'transmitting')
  assert.equal(classifyNfceRecordStatus({ status: 'not_transmitted' }), 'not_transmitted')
  assert.equal(classifyNfceRecordStatus({ status: 'denied' }), 'denied')
  assert.equal(classifyNfceRecordStatus({ status: 'rejected' }), 'rejected')
  assert.equal(classifyNfceRecordStatus({ status: 'transmission_error' }), 'transmitting')
})

const saleOk = {
  number: 'VENDA-1', discount: 0, total: 100,
  items: [{ name: 'Produto', quantity: 2, unit_price: 50, total: 100 }],
  payments: [{ method: 'cash', amount: 100 }],
}

test('pré-validação aprova venda consistente e calcula troco em dinheiro', () => {
  assert.deepEqual(validateSaleForNfce({ sale: saleOk }), { missing: [], troco: 0 })
  const withChange = validateSaleForNfce({
    sale: { ...saleOk, payments: [{ method: 'cash', amount: 120 }] },
  })
  assert.deepEqual(withChange, { missing: [], troco: 20 })
})

test('pré-validação bloqueia antes de reservar: item, desconto, pagamento, consumidor', () => {
  const itemMismatch = validateSaleForNfce({
    sale: { ...saleOk, items: [{ name: 'Produto', quantity: 2, unit_price: 50, total: 90 }], total: 90, payments: [{ method: 'cash', amount: 90 }] },
  })
  assert.match(itemMismatch.missing.join(','), /quantidade × valor unitário/)

  const badDiscount = validateSaleForNfce({ sale: { ...saleOk, discount: -1, total: 101, payments: [{ method: 'cash', amount: 101 }] } })
  assert.match(badDiscount.missing.join(','), /desconto/)

  const zeroPayment = validateSaleForNfce({
    sale: { ...saleOk, payments: [{ method: 'cash', amount: 0 }, { method: 'pix', amount: 100 }] },
  })
  assert.match(zeroPayment.missing.join(','), /pagamento 1/)

  const badConsumer = validateSaleForNfce({ sale: saleOk, consumerDocument: '52998224726' })
  assert.match(badConsumer.missing.join(','), /consumidor/)
})
