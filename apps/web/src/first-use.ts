// Primeira utilizacao (conta nova, banco limpo): mensagens e validacoes puras
// para nao travar em silencio nem mostrar erro cru em ingles do Supabase.

// Traduz os erros de autenticacao mais comuns na criacao da primeira conta e
// no primeiro login. Erro desconhecido volta como veio (melhor que esconder).
export function authErrorMessage(message: string): string {
  const normalized = message.toLowerCase()
  if (normalized.includes('user already registered') || normalized.includes('already been registered')) {
    return 'Este e-mail já tem uma conta. Volte para o login e entre com a senha, ou use "Esqueci minha senha".'
  }
  if (normalized.includes('invalid login credentials')) {
    return 'E-mail ou senha incorretos. Confira os dois e tente de novo; se ainda não tem conta, clique em "Criar uma conta".'
  }
  if (normalized.includes('email not confirmed')) {
    return 'Este e-mail ainda não foi confirmado. Abra a caixa de entrada e clique no link de confirmação.'
  }
  if (normalized.includes('password should be at least') || normalized.includes('password is too weak')) {
    return 'Senha muito curta ou fraca. Use pelo menos 8 caracteres.'
  }
  if (normalized.includes('unable to validate email') || normalized.includes('invalid email')) {
    return 'E-mail inválido. Confira o endereço digitado.'
  }
  if (normalized.includes('rate limit') || normalized.includes('too many requests')) {
    return 'Muitas tentativas seguidas. Aguarde um minuto e tente de novo.'
  }
  if (normalized.includes('failed to fetch') || normalized.includes('network')) {
    return 'Sem conexão com o servidor. Confira a internet do computador e tente de novo.'
  }
  return message
}

// Numero digitado na loja vem com virgula ("8,50", "1.234,56") e o
// input type=number do navegador descarta isso em silencio, virando 0:
// era assim que preco/estoque "nao salvava". Aceita virgula e ponto.
// Vazio vira 0; texto invalido vira NaN para a validacao apontar.
export function parseLooseNumber(value: string): number {
  const raw = String(value || '').trim().replace(/^R\$\s*/i, '').replace(/\s/g, '')
  if (!raw) return 0
  if (raw.includes(',')) return Number(raw.replaceAll('.', '').replace(',', '.'))
  // pt-BR: "1.500" e milhar (1500), nao 1,5; "1.5" continua decimal.
  if (/^-?\d{1,3}(\.\d{3})+$/.test(raw)) return Number(raw.replaceAll('.', ''))
  return Number(raw)
}

// Casas decimais digitadas ("8,505" -> 3; "1.500" milhar -> 0). Preco com
// mais de 2 casas ou estoque com mais de 3 seria arredondado em silencio
// pelo banco: a validacao aponta antes de salvar.
export function decimalPlacesOf(value: string): number {
  const raw = String(value || '').trim().replace(/^R\$\s*/i, '').replace(/\s/g, '')
  if (!raw) return 0
  if (raw.includes(',')) return raw.split(',')[1]?.replace(/\D/g, '').length || 0
  if (/^-?\d{1,3}(\.\d{3})+$/.test(raw)) return 0
  if (raw.includes('.')) return raw.split('.')[1]?.replace(/\D/g, '').length || 0
  return 0
}

// Produto sem preco de venda entra no PDV custando R$ 0,00 em silencio.
// Retorna a mensagem de erro junto ao botao, ou '' se estiver tudo certo.
export function productPriceError(costPrice: string, salePrice: string): string {
  const sale = parseLooseNumber(salePrice)
  if (!Number.isFinite(sale) || sale <= 0) {
    return 'Informe o preço de venda maior que zero: sem ele o produto entra na venda custando R$ 0,00.'
  }
  const cost = parseLooseNumber(costPrice)
  if (!Number.isFinite(cost) || cost < 0) {
    return 'Preço de custo inválido. Use zero ou um valor positivo.'
  }
  if (decimalPlacesOf(salePrice) > 2 || decimalPlacesOf(costPrice) > 2) {
    return 'Preço tem no máximo 2 casas decimais (centavos). Confira o valor digitado.'
  }
  return ''
}

// Estoque inicial/atual e minimo: vazio e zero, virgula vale, negativo
// ou texto invalido aponta o erro em vez de salvar 0 em silencio.
export function productStockError(stock: string, minimumStock: string): string {
  const current = parseLooseNumber(stock)
  if (!Number.isFinite(current) || current < 0) {
    return 'Estoque inválido. Informe a quantidade que já existe na loja (ex.: 9 ou 9,5), ou deixe zero.'
  }
  const minimum = parseLooseNumber(minimumStock)
  if (!Number.isFinite(minimum) || minimum < 0) {
    return 'Estoque mínimo inválido. Use zero ou uma quantidade positiva.'
  }
  if (decimalPlacesOf(stock) > 3 || decimalPlacesOf(minimumStock) > 3) {
    return 'Estoque tem no máximo 3 casas decimais (ex.: 9,500 kg). Confira a quantidade.'
  }
  return ''
}

// O banco concede UPDATE de products coluna a coluna e store_id fica de
// fora de proposito (produto nao muda de loja). Mandar store_id no UPDATE
// fazia o Postgres recusar com "permission denied" mesmo para o
// proprietario (tela do Daniel em 25/12/2026); o payload de edicao sai sem
// store_id e a linha e localizada por id + store_id no filtro.
export function productUpdatePayload<T extends Record<string, unknown>>(payload: T): Omit<T, 'store_id'> {
  const { store_id: _storeId, ...rest } = payload
  return rest
}

// Erro cru do banco ao salvar produto (ex.: codigo de barras repetido).
export function productSaveErrorMessage(message: string): string {
  const normalized = message.toLowerCase()
  if (normalized.includes('duplicate key') || normalized.includes('unique constraint')) {
    return 'Já existe um produto com este código de barras nesta loja. Confira o código ou edite o produto existente.'
  }
  if (normalized.includes('row-level security') || normalized.includes('permission denied')) {
    return 'O banco recusou salvar o produto por permissão. Confira se você entrou com a conta do proprietário ou gerente da loja e tente de novo.'
  }
  return message
}
