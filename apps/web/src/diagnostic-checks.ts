// Regras puras do diagnostico "Conexao e Banco de Dados".
// Item informativo (status 'info', ex.: historico de migrations que o app
// nao consegue enumerar) nunca reprova o resumo de estruturas: ele nao e
// falha, e so uma limitacao conhecida da verificacao pela tela.

export type DiagnosticCheckStatus =
  | 'passed' | 'failed' | 'warning' | 'not_run' | 'blocked' | 'info'

export function diagnosticStructureStatus(
  checks: ReadonlyArray<{ status: DiagnosticCheckStatus }>,
): DiagnosticCheckStatus {
  const relevant = checks.filter(check => check.status !== 'info')
  if (relevant.some(check => check.status === 'failed')) return 'failed'
  if (relevant.length > 0 && relevant.every(check => check.status === 'passed')) return 'passed'
  if (relevant.length > 0 && relevant.every(check => check.status === 'not_run')) return 'not_run'
  return 'blocked'
}
