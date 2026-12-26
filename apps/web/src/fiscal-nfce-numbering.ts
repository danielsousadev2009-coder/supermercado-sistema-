// Numeração NFC-e por ambiente e recuperação de pendentes — lógica pura.
//
// Homologação e produção têm série e próximo número próprios (migration
// 202612250010). A tela nunca lê o contador legado (nfce_series /
// nfce_next_number) nem copia o contador de um ambiente para o outro:
// trocar de ambiente recarrega os valores salvos daquele ambiente, e
// bloquear a emissão não altera numeração nenhuma.

import { NFCE_MAX_NUMBER, NFCE_MAX_SERIES } from './fiscal-uf.ts'

export type NfceEnvironment = 'homologacao' | 'producao'
export type NfceNumbering = { series: number; nextNumber: number }
export type NfceNumberingByEnvironment = Record<NfceEnvironment, NfceNumbering>

type FiscalConfigurationRow = {
  nfce_environment?: string | null
  nfce_series?: number | null
  nfce_next_number?: number | null
  nfce_series_homologacao?: number | null
  nfce_next_number_homologacao?: number | null
  nfce_series_producao?: number | null
  nfce_next_number_producao?: number | null
} | null | undefined

function validSeries(value: unknown): number {
  const series = Number(value)
  return Number.isInteger(series) && series >= 1 && series <= NFCE_MAX_SERIES ? series : 1
}

function validNextNumber(value: unknown): number {
  const next = Number(value)
  return Number.isInteger(next) && next >= 1 && next <= NFCE_MAX_NUMBER ? next : 1
}

export function numberingForEnvironment(
  fiscal: FiscalConfigurationRow,
  environment: NfceEnvironment,
): NfceNumbering {
  const seriesColumn = environment === 'producao'
    ? fiscal?.nfce_series_producao
    : fiscal?.nfce_series_homologacao
  const nextColumn = environment === 'producao'
    ? fiscal?.nfce_next_number_producao
    : fiscal?.nfce_next_number_homologacao
  if (seriesColumn != null && nextColumn != null) {
    return { series: validSeries(seriesColumn), nextNumber: validNextNumber(nextColumn) }
  }
  // Banco anterior à migration por ambiente: o contador legado só vale para
  // o ambiente que estava configurado; o outro começa na mesma série, nº 1
  // (mesma regra do backfill da migration). Nunca copia o próximo número.
  const legacyIsThisEnvironment = fiscal?.nfce_environment === environment
  return {
    series: validSeries(seriesColumn ?? fiscal?.nfce_series),
    nextNumber: validNextNumber(
      nextColumn ?? (legacyIsThisEnvironment ? fiscal?.nfce_next_number : 1),
    ),
  }
}

export function numberingByEnvironment(
  fiscal: FiscalConfigurationRow,
): NfceNumberingByEnvironment {
  return {
    homologacao: numberingForEnvironment(fiscal, 'homologacao'),
    producao: numberingForEnvironment(fiscal, 'producao'),
  }
}

// O que a habilitação/bloqueio envia ao banco: bloquear NUNCA altera
// série/número; habilitar só envia se a pessoa mudou os campos daquele
// ambiente (sem mudança, null = mantém o contador salvo).
export function activationNumberingPayload(input: {
  enabled: boolean
  typed: NfceNumbering
  saved: NfceNumbering
}): { p_series: number | null; p_next_number: number | null } {
  if (!input.enabled) return { p_series: null, p_next_number: null }
  return {
    p_series: input.typed.series !== input.saved.series ? input.typed.series : null,
    p_next_number: input.typed.nextNumber !== input.saved.nextNumber
      ? input.typed.nextNumber
      : null,
  }
}

// Mudança de numeração que exige confirmação explícita antes de habilitar:
// série diferente, número alto, salto grande ou retrocesso.
export function numberingChangeNeedsConfirmation(
  typed: NfceNumbering,
  saved: NfceNumbering,
): boolean {
  if (typed.series !== saved.series) return true
  if (typed.nextNumber === saved.nextNumber) return false
  if (typed.nextNumber < saved.nextNumber) return true
  if (Math.abs(typed.nextNumber - saved.nextNumber) >= 1000) return true
  return typed.nextNumber >= 10000
}

// Depois da reserva: se o número reservado é menor que o próximo salvo, ele
// foi reciclado (rejeitado/não transmitido) e o próximo exibido continua
// sendo o contador salvo — não reservado+1.
export function nextNumberAfterReservation(
  savedNextNumber: number,
  reservedNumber: number,
): { displayNextNumber: number; recycled: boolean } {
  if (reservedNumber < savedNextNumber) {
    return { displayNextNumber: savedNextNumber, recycled: true }
  }
  return { displayNextNumber: reservedNumber + 1, recycled: false }
}

export type FiscalDocumentSummary = {
  id: string
  status: string
  access_key: string | null
  created_at: string
  [key: string]: unknown
}

// Junta recentes + todos os pendentes (sem limite), sem duplicar, mais
// recentes primeiro. Pendente antigo nunca some da tela por causa do
// limite de 50 recentes.
export function mergeFiscalDocuments<T extends FiscalDocumentSummary>(
  recent: T[],
  pending: T[],
): T[] {
  const byId = new Map<string, T>()
  for (const document of [...pending, ...recent]) {
    if (!byId.has(document.id)) byId.set(document.id, document)
  }
  return [...byId.values()].sort((a, b) =>
    String(b.created_at).localeCompare(String(a.created_at)))
}

export type PendingRecoveryAction =
  | 'consult'
  | 'release_untransmitted'
  | 'blocked_key_without_xml'
  | 'none'

// Recuperação guiada de documento preso em 'transmitting':
// - com chave + XML assinado: consultar a SEFAZ;
// - sem chave e sem XML: prova estrutural de não transmissão (o XML é
//   vinculado ao documento ANTES de transmitir; sem vínculo, nada saiu),
//   então pode liberar como não transmitido pela RPC guardada;
// - com chave mas sem XML: estado inconsistente, não liberar nem retransmitir.
export function pendingRecoveryAction(document: {
  status: string
  access_key: string | null
  xml_signed?: string | null
}): PendingRecoveryAction {
  if (document.status !== 'transmitting' && document.status !== 'pending') return 'none'
  if (document.access_key && document.xml_signed) return 'consult'
  if (!document.access_key && !document.xml_signed) return 'release_untransmitted'
  return 'blocked_key_without_xml'
}

// Classifica o resultado do bridge para registro no banco. Com XML/chave
// vinculados, 'not_transmitted' é proibido: vira 'transmitting' consultável.
export function classifyNfceRecordStatus(result: {
  status?: string
  accessKey?: string | null
  signedXml?: string | null
}): 'denied' | 'rejected' | 'transmitting' | 'not_transmitted' {
  if (result.status === 'denied') return 'denied'
  if (result.status === 'rejected') return 'rejected'
  if (result.status === 'transmission_error' || result.status === 'not_authorized') {
    return 'transmitting'
  }
  if (result.accessKey || result.signedXml) return 'transmitting'
  return 'not_transmitted'
}
