export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round((value + Number.EPSILON) * 100) / 100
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
  const numericDiscount = Number(discount || 0)
  const total = Math.max(
    roundMoney(subtotal - (Number.isFinite(numericDiscount) ? numericDiscount : 0)),
    0,
  )
  return { subtotal, total }
}

export function calculateChange(received: number | string, total: number): number {
  const numericReceived = Number(received || 0)
  if (!Number.isFinite(numericReceived) || !Number.isFinite(total)) return 0
  return roundMoney(Math.max(numericReceived - roundMoney(total), 0))
}

export function calculateInstallmentsTotal(
  installments: Array<{ amount: number | string }>,
): number {
  return roundMoney(installments.reduce((sum, installment) => {
    const amount = Number(installment.amount || 0)
    return sum + (Number.isFinite(amount) ? amount : 0)
  }, 0))
}
