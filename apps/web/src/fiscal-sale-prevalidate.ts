// Pré-validação da venda ANTES de reservar numeração NFC-e.
// Espelha as regras do builder do desktop (apps/desktop/src/fiscal.cjs):
// se algo aqui falhar, nenhuma numeração é reservada nem consumida.

import { checkConsumerDocument } from './fiscal-field-checks.ts'

export type NfceSaleItemInput = {
  name: string
  quantity: number
  unit_price: number
  total: number
}

export type NfceSalePaymentInput = { method: string; amount: number }

export type NfceSaleInput = {
  number: string
  discount: number
  total: number
  items: NfceSaleItemInput[]
  payments: NfceSalePaymentInput[]
}

const KNOWN_PAYMENT_METHODS = new Set([
  'cash', 'credit', 'debit', 'store_credit', 'pix', 'transfer', 'other', 'voucher_food', 'voucher_meal',
])

// Half-up decimal igual ao Postgres (4,35 x 0,5 = 2,18, nao 2,17).
function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Number(`${Math.round(Number(`${value}e2`))}e-2`)
}

export function validateSaleForNfce(input: {
  sale: NfceSaleInput
  consumerDocument?: string
}): { missing: string[]; troco: number } {
  const missing: string[] = []
  const { sale } = input
  const items = sale.items || []
  const payments = sale.payments || []

  if (!sale.number || items.length === 0) missing.push('itens de uma venda concluída')

  let totalItems = 0
  for (const item of items) {
    const quantity = Number(item.quantity)
    const unitPrice = Number(item.unit_price)
    const total = Number(item.total)
    totalItems += Number.isFinite(total) ? total : 0
    if (!Number.isFinite(quantity) || quantity <= 0) {
      missing.push(`${item.name}: quantidade deve ser maior que zero`)
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      missing.push(`${item.name}: valor unitário inválido`)
    }
    if (!Number.isFinite(total) || total < 0) {
      missing.push(`${item.name}: total do item inválido`)
    } else if (Number.isFinite(quantity) && Number.isFinite(unitPrice) &&
        Math.abs(roundMoney(quantity * unitPrice) - roundMoney(total)) > 0.01) {
      missing.push(
        `${item.name}: total (${roundMoney(total)}) diferente de quantidade × ` +
        `valor unitário (${roundMoney(quantity * unitPrice)})`,
      )
    }
  }

  const discount = Number(sale.discount || 0)
  const saleTotal = Number(sale.total)
  if (!Number.isFinite(discount) || discount < 0) {
    missing.push('desconto da venda inválido (não pode ser negativo)')
  } else if (roundMoney(discount) > roundMoney(totalItems) + 0.01) {
    missing.push('desconto da venda maior que o total dos itens')
  }
  if (!Number.isFinite(saleTotal) || saleTotal <= 0) {
    missing.push('total da venda deve ser maior que zero')
  } else if (Math.abs(roundMoney(totalItems - discount) - roundMoney(saleTotal)) > 0.01) {
    missing.push('totais da venda inconsistentes (itens − desconto ≠ total)')
  }

  if (payments.length === 0) missing.push('formas de pagamento da venda')
  let paymentTotal = 0
  let cashTotal = 0
  payments.forEach((payment, index) => {
    const amount = Number(payment.amount)
    paymentTotal += Number.isFinite(amount) ? amount : 0
    if (payment.method === 'cash' && Number.isFinite(amount)) cashTotal += amount
    if (!Number.isFinite(amount) || amount <= 0) {
      missing.push(`pagamento ${index + 1} com valor inválido (deve ser maior que zero)`)
    }
    if (!KNOWN_PAYMENT_METHODS.has(payment.method)) {
      missing.push(`forma de pagamento não mapeada para NFC-e: ${payment.method}`)
    }
  })

  // Troco: o que foi pago em dinheiro acima do total. Vai para o XML
  // (vTroco) e o pagamento em dinheiro entra pelo valor recebido.
  const troco = Number.isFinite(saleTotal)
    ? roundMoney(Math.max(0, paymentTotal - saleTotal))
    : 0
  if (troco > 0 && roundMoney(troco) > roundMoney(cashTotal) + 0.01) {
    missing.push('pagamento acima do total sem dinheiro para o troco')
  }
  if (Number.isFinite(saleTotal) &&
      Math.abs(roundMoney(paymentTotal - troco) - roundMoney(saleTotal)) > 0.01) {
    missing.push('pagamentos da venda não correspondem ao total')
  }

  const consumer = checkConsumerDocument(input.consumerDocument || '')
  if (!consumer.ok) missing.push(`consumidor: ${consumer.message}`)

  return { missing: [...new Set(missing)], troco }
}
