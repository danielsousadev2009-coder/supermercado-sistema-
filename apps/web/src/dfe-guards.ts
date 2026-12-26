// Guardas da entrada DF-e (varredura 26/12/2026, bug 6): confirmar
// entrada sem itens/XML completo e manifestação irreversível sem
// confirmação explícita com nome e valor da nota.

export function confirmEntryBlockReason(input: {
  documentSchema: string
  situation: string | null
  itemCount: number
}): string | null {
  if (input.documentSchema !== 'procNFe') {
    return 'Esta nota ainda é só resumo: dê ciência da operação e baixe o XML completo antes de confirmar a entrada em estoque.'
  }
  if (input.situation !== '1') {
    return 'Nota sem situação autorizada confirmada (cancelada, denegada ou desconhecida) não entra em estoque.'
  }
  if (input.itemCount <= 0) {
    return 'Esta nota não tem itens carregados: recarregue a tela e baixe o XML completo antes de confirmar a entrada. Nada foi lançado no estoque.'
  }
  return null
}

const manifestationLabels: Record<string, string> = {
  ciencia: 'Ciência da operação',
  confirmacao: 'Confirmação da operação',
  desconhecimento: 'Desconhecimento da operação',
  naoRealizada: 'Operação não realizada',
}

export function manifestationLabel(type: string): string {
  return manifestationLabels[type] || type
}

// Manifestação na SEFAZ é irreversível (confirmação/desconhecimento não
// têm desfazer): a confirmação mostra fornecedor, nota e valor.
export function manifestationConfirmMessage(input: {
  type: string
  issuerName: string | null
  number: string | null
  total: number | null
}): string {
  const label = manifestationLabel(input.type)
  const issuer = input.issuerName?.trim() || 'fornecedor não identificado'
  const number = input.number ? `nota ${input.number}` : 'nota sem número'
  const total = input.total !== null && Number.isFinite(Number(input.total))
    ? Number(input.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : 'valor não informado'
  return `${label} na SEFAZ é irreversível.\n\nFornecedor: ${issuer}\n${number} • ${total}\n\nConfirmar a manifestação desta nota?`
}

export function manifestationStatusLabel(status: string | null): string {
  if (!status) return ''
  return manifestationLabels[status] || status
}
