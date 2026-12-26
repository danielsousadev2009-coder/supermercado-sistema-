// Decisão pura do PDV: ao finalizar a venda, emitir NFC-e automaticamente
// no ambiente habilitado pelo proprietário, salvo opção visível de não
// emitir nesta venda. Sem habilitação, nada é transmitido e o papel é só
// comprovante não fiscal.

export type PdvNfceEnvironment = 'homologacao' | 'producao'

export type PdvNfceDecision =
  | { action: 'emit'; environment: PdvNfceEnvironment; production: boolean }
  | { action: 'skip'; reason: string }

export function decidePdvNfce(input: {
  optOut: boolean
  role: string | null | undefined
  config: {
    nfce_enabled?: boolean | null
    nfce_environment?: string | null
    nfce_authorization_mode?: string | null
  } | null | undefined
}): PdvNfceDecision {
  if (input.optOut) {
    return {
      action: 'skip',
      reason: 'NFC-e não emitida nesta venda (opção marcada no PDV). O comprovante impresso não é nota fiscal.',
    }
  }
  const environment: PdvNfceEnvironment =
    input.config?.nfce_environment === 'producao' ? 'producao' : 'homologacao'
  if (input.config?.nfce_enabled !== true ||
      input.config?.nfce_authorization_mode !== environment) {
    return {
      action: 'skip',
      reason: 'Venda finalizada sem NFC-e: a emissão não está habilitada na tela Fiscal. O comprovante impresso não é nota fiscal.',
    }
  }
  if (input.role !== 'owner') {
    return {
      action: 'skip',
      reason: 'Venda finalizada sem NFC-e: somente o proprietário pode transmitir. Emita depois na tela Fiscal com a conta do proprietário; o comprovante não é nota fiscal.',
    }
  }
  return { action: 'emit', environment, production: environment === 'producao' }
}

export function pdvNfceFailureMessage(detail: string): string {
  return `Venda registrada, mas a NFC-e não foi autorizada: ${detail} ` +
    'A venda ficou guardada; corrija e use "Emitir NFC-e da última venda" ou a tela Fiscal. ' +
    'O comprovante impresso não é nota fiscal.'
}
