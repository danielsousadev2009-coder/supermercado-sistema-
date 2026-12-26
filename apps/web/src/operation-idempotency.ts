// Chave idempotente por tentativa (varredura 26/12/2026, bug 3), mesmo
// padrão da venda: repetir exatamente a mesma operação (clique duplo,
// rede caiu e clicou de novo) reusa a chave e o banco devolve o resultado
// já gravado em vez de duplicar compra/pagamento. Mudou qualquer dado,
// é outra operação e ganha chave nova.

export type AttemptKeyTracker = {
  keyFor: (fingerprint: string) => string
  clear: () => void
}

export function createAttemptKeyTracker(
  generate: () => string = () => crypto.randomUUID(),
): AttemptKeyTracker {
  let currentFingerprint: string | null = null
  let currentKey: string | null = null
  return {
    keyFor(fingerprint) {
      if (currentKey && currentFingerprint === fingerprint) return currentKey
      currentFingerprint = fingerprint
      currentKey = generate()
      return currentKey
    },
    clear() {
      currentFingerprint = null
      currentKey = null
    },
  }
}
