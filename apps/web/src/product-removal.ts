// Exclusão de produto: com histórico (compra, venda, estoque, nota de
// entrada) o produto é inativado, nunca apagado, para o histórico continuar
// íntegro. Sem nenhum vínculo, exclui de verdade. A decisão é do banco
// (RPC remove_product); aqui ficam as mensagens em pt-BR e a tradução de
// erros — erro cru do banco nunca aparece na tela.

export type ProductRemovalAction = 'deleted' | 'inactivated' | 'already_inactive'

export function parseProductRemovalResult(data: unknown): ProductRemovalAction | null {
  const row = Array.isArray(data) ? data[0] : data
  if (!row || typeof row !== 'object') return null
  const action = (row as { action?: unknown }).action
  return action === 'deleted' || action === 'inactivated' || action === 'already_inactive'
    ? action
    : null
}

export function productRemovalConfirmMessage(name: string, status: string): string {
  if (status === 'inactive') {
    return `Excluir "${name}" de vez?\n\nSe ele tiver histórico de compra, venda ou estoque, ele continua inativo (fora do PDV) e o histórico fica guardado.`
  }
  return `Excluir "${name}"?\n\nSe ele já tiver compra, venda ou movimentação de estoque, ele será inativado: some do PDV, mas o histórico continua guardado. Sem histórico, é excluído de vez.`
}

export function productRemovalSuccessMessage(name: string, action: ProductRemovalAction): string {
  if (action === 'deleted') return `"${name}" excluído.`
  if (action === 'already_inactive') {
    return `"${name}" já estava inativo e tem histórico, então continua guardado fora do PDV.`
  }
  return `"${name}" tem histórico de compra, venda ou estoque, então foi inativado: saiu do PDV e o histórico continua guardado.`
}

type DbErrorLike = { code?: unknown; message?: unknown; details?: unknown } | null | undefined

const KNOWN_MESSAGES: Array<[RegExp, string]> = [
  [/apenas propriet|propriet[aá]rios e gerentes|sem permiss/i,
    'Sem permissão para isso com este usuário. Entre com a conta do proprietário ou de um gerente da loja.'],
  [/produto n[aã]o encontrado/i, 'Produto não encontrado. Atualize a lista e tente de novo.'],
  [/fornecedor n[aã]o encontrado/i, 'Fornecedor não encontrado. Atualize a lista e tente de novo.'],
]

// Traduz erro do banco (FK, RLS, permissão) para pt-BR simples. Nunca
// devolve a mensagem crua: constraint, tabela e policy não vão para a tela.
export function friendlyDbErrorMessage(error: DbErrorLike, fallback: string): string {
  const code = typeof error?.code === 'string' ? error.code : ''
  const message = typeof error?.message === 'string' ? error.message : ''
  for (const [pattern, friendly] of KNOWN_MESSAGES) {
    if (pattern.test(message)) return friendly
  }
  if (code === '23503' || /foreign key|violates.*constraint/i.test(message)) {
    return 'Não deu para excluir porque já existe histórico ligado a este cadastro. Inative em vez de excluir, assim o histórico continua guardado.'
  }
  if (code === '42501' || /permission denied|row-level security|rls/i.test(message)) {
    return 'Sem permissão para isso com este usuário. Entre com a conta do proprietário ou de um gerente da loja.'
  }
  if (code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(message)) {
    return 'O banco ainda não recebeu a atualização desta função. Avise o suporte para aplicar a migration mais recente.'
  }
  if (/failed to fetch|network|fetch/i.test(message)) {
    return 'Sem conexão com o banco agora. Confira a internet e tente de novo.'
  }
  return fallback
}
