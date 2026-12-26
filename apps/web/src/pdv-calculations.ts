function loose(value: number | string): number {
  if (typeof value === 'number') return value
  const raw = String(value || '').trim().replace(/^R\$\s*/i, '').replace(/\s/g, '')
  if (!raw) return 0
  if (raw.includes(',')) return Number(raw.replaceAll('.', '').replace(',', '.'))
  // pt-BR: "1.500" e milhar (mil e quinhentos), nao 1,5.
  if (/^-?\d{1,3}(\.\d{3})+$/.test(raw)) return Number(raw.replaceAll('.', ''))
  return Number(raw)
}

// Half-up decimal de verdade (igual ao round(numeric,2) do Postgres):
// 4,35 x 0,5 = 2,175 -> 2,18. Math.round((v+EPSILON)*100) dava 2,17
// porque 2,175 em binario e 2,174999...; o deslocamento pela string
// decimal ("2.175e2" = 217.5 exato) arredonda como o banco.
export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0
  const shifted = Number(`${value}e2`)
  if (!Number.isFinite(shifted)) return Math.round(value * 100) / 100
  return Number(`${Math.round(shifted)}e-2`)
}

export function calculatePdvTotals(
  items: Array<{ sale_price: number; quantity: number }>,
  discount: number | string,
) {
  const subtotal = roundMoney(items.reduce((sum, item) => {
    const linePrice = Number(item.sale_price)
    const quantity = Number(item.quantity)
    if (!Number.isFinite(linePrice) || !Number.isFinite(quantity)) return sum
    return sum + roundMoney(linePrice * quantity)
  }, 0))
  const numericDiscount = loose(discount)
  const total = Math.max(
    roundMoney(subtotal - (Number.isFinite(numericDiscount) ? numericDiscount : 0)),
    0,
  )
  return { subtotal, total }
}

export function calculateChange(received: number | string, total: number): number {
  const numericReceived = loose(received)
  if (!Number.isFinite(numericReceived) || !Number.isFinite(total)) return 0
  return roundMoney(Math.max(numericReceived - roundMoney(total), 0))
}

export function calculateInstallmentsTotal(
  installments: Array<{ amount: number | string }>,
): number {
  return roundMoney(installments.reduce((sum, installment) => {
    const amount = loose(installment.amount)
    return sum + (Number.isFinite(amount) ? amount : 0)
  }, 0))
}
