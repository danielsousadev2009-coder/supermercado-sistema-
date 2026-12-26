// Painel do dia (tela inicial): resumo simples do que a Zenira precisa ver
// ao abrir o sistema. Funcoes puras para testar sem banco.

export type DaySale = {
  total: number | string
  sale_payments?: Array<{ method: string; amount: number | string }> | null
}

export type DayProduct = {
  id: string
  name: string
  stock: number | string
  minimum_stock: number | string
  unit?: string | null
}

export type DayPayable = {
  id: string
  due_date: string
  amount: number | string
  paid_amount: number | string
  status: string
  purchases?: {
    invoice_number: string | null
    suppliers: { name: string } | null
  } | null
}

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Dinheiro',
  pix: 'Pix',
  debit: 'Débito',
  credit: 'Crédito',
  store_credit: 'Fiado',
  voucher_food: 'Vale Alimentação',
  voucher_meal: 'Vale Refeição',
  transfer: 'Transferência',
  other: 'Outro',
}

export function paymentMethodLabel(method: string): string {
  return PAYMENT_METHOD_LABELS[method] || method
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

// Inicio e fim do dia local (computador da loja), em ISO para a consulta.
export function localDayRange(now = new Date()): { startIso: string; endIso: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return { startIso: start.toISOString(), endIso: end.toISOString() }
}

export function summarizeDaySales(sales: DaySale[]): {
  total: number
  count: number
  byMethod: Array<{ method: string; label: string; total: number }>
} {
  let total = 0
  const methods = new Map<string, number>()
  for (const sale of sales) {
    total += Number(sale.total) || 0
    for (const payment of sale.sale_payments || []) {
      const amount = Number(payment.amount) || 0
      methods.set(payment.method, (methods.get(payment.method) || 0) + amount)
    }
  }
  const byMethod = [...methods.entries()]
    .map(([method, methodTotal]) => ({
      method,
      label: paymentMethodLabel(method),
      total: round2(methodTotal),
    }))
    .sort((a, b) => b.total - a.total)
  return { total: round2(total), count: sales.length, byMethod }
}

// Produtos acabando: estoque zerado/negativo ou no minimo (ou abaixo).
// Zerados primeiro, depois os mais perto de acabar.
export function lowStockProducts<T extends DayProduct>(products: T[], limit = 8): T[] {
  return products
    .filter(product => Number(product.stock) <= Number(product.minimum_stock))
    .sort((a, b) => Number(a.stock) - Number(b.stock))
    .slice(0, limit)
}

// Contas a pagar pendentes vencendo de hoje ate daqui a `days` dias,
// incluindo vencidas (saldo em aberto). Ordenadas pelo vencimento.
export function payablesDueSoon<T extends DayPayable>(
  payables: T[],
  today: string,
  days = 7,
): Array<T & { balance: number; overdue: boolean }> {
  const limitDate = new Date(`${today}T00:00:00`)
  limitDate.setDate(limitDate.getDate() + days)
  const limit = localToday(limitDate)
  return payables
    .filter(payable => payable.status === 'pending' && payable.due_date <= limit)
    .map(payable => ({
      ...payable,
      balance: round2((Number(payable.amount) || 0) - (Number(payable.paid_amount) || 0)),
      overdue: payable.due_date < today,
    }))
    .filter(payable => payable.balance > 0)
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
}

export function localToday(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
