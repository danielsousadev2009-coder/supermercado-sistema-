export function parseReceiptMoney(value: string): number | null {
  const normalized = String(value).replace(/[^\d,.-]/g, '')
  if (!normalized) return null
  const numeric = Number(normalized.includes(',')
    ? normalized.replace(/\./g, '').replace(',', '.')
    : /^-?\d{1,3}(\.\d{3})+$/.test(normalized)
      ? normalized.replace(/\./g, '')
      : normalized)
  return Number.isFinite(numeric) ? numeric : null
}

export function formatReceiptMoney(value: string): string {
  const numeric = parseReceiptMoney(value)
  if (numeric === null) return String(value)
  return numeric.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function wrapReceiptLine(value: string, maxWidth = 32): string[] {
  const width = Math.max(1, Math.floor(maxWidth))
  const words = value.trim().split(/\s+/)
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line)
      line = ''
    }
    line = line ? `${line} ${word}` : word
    while (line.length > width) {
      lines.push(line.slice(0, width))
      line = line.slice(width)
    }
  }
  if (line || lines.length === 0) lines.push(line)
  return lines
}
