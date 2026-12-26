// Assinatura SaaS por loja: regras puras espelhadas na migration
// 202612260025 (admin_mark_paid usa a mesma regra de renovacao).
export type SubscriptionStatus = 'active' | 'blocked' | 'cancelled'
export type EffectiveSubscriptionStatus = 'active' | 'overdue' | 'blocked' | 'cancelled'

export function effectiveSubscriptionStatus(
  status: string | null | undefined,
  dueDate: string | null | undefined,
  today: string,
): EffectiveSubscriptionStatus {
  if (status === 'blocked') return 'blocked'
  if (status === 'cancelled') return 'cancelled'
  if (dueDate && dueDate < today) return 'overdue'
  return 'active'
}

export function subscriptionStatusLabel(status: EffectiveSubscriptionStatus): string {
  return {
    active: 'Ativa',
    overdue: 'Vencida',
    blocked: 'Bloqueada',
    cancelled: 'Cancelada',
  }[status]
}

// Marcar pago renova um mes: se ainda nao venceu, soma do vencimento
// atual (nao perde dias pagos); se ja venceu, soma de hoje.
export function nextDueDate(dueDate: string | null | undefined, today: string): string {
  const base = dueDate && dueDate > today ? dueDate : today
  const [year, month, day] = base.split('-').map(Number)
  const targetMonth = month === 12 ? 1 : month + 1
  const targetYear = month === 12 ? year + 1 : year
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate()
  const targetDay = Math.min(day, lastDay)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${targetYear}-${pad(targetMonth)}-${pad(targetDay)}`
}

export function daysUntilDue(dueDate: string | null | undefined, today: string): number | null {
  if (!dueDate) return null
  const ms = Date.parse(`${dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)
  return Math.round(ms / 86400000)
}
