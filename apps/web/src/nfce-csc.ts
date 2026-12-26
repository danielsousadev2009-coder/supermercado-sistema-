// Salvamento do CSC da NFC-e no computador da loja.
// Lógica pura e testável: validação com mensagem específica e chamada ao
// bridge local. O código CSC nunca sai do desktop (não vai ao Supabase).

export type NfceCscValidation =
  | { ok: true; cscId: string; csc: string }
  | { ok: false; error: string }

// Cola do site da SEFAZ costuma trazer espaços e quebras de linha.
// Remove todo o espaço em branco sem alterar o conteúdo válido.
export function normalizeCscCode(value: string): string {
  return value.replace(/\s+/g, '')
}

// CSC ID: 1 a 6 digitos, diferente de zero, sem zeros a esquerda
// (a SEFAZ mostra '000002'; o QR Code usa '2').
export function normalizeCscId(value: string | null | undefined): string | null {
  const raw = String(value ?? '').trim()
  if (!/^\d{1,6}$/.test(raw)) return null
  const normalized = raw.replace(/^0+(?=\d)/, '')
  return normalized === '0' ? null : normalized
}

export function validateNfceCsc(cscIdRaw: string, cscRaw: string): NfceCscValidation {
  const rawId = cscIdRaw.trim()
  if (!rawId) {
    return { ok: false, error: 'Falta o CSC ID: informe o número do identificador que a SEFAZ mostrou.' }
  }
  if (!/^\d+$/.test(rawId)) {
    return { ok: false, error: 'O CSC ID deve ter só números. Confira o identificador no site da SEFAZ.' }
  }
  const cscId = normalizeCscId(rawId)
  if (!cscId) {
    return {
      ok: false,
      error: 'CSC ID inválido: ele é um número pequeno, de 1 a 6 dígitos e diferente de zero. Confira o identificador no site da SEFAZ.',
    }
  }
  const csc = normalizeCscCode(cscRaw)
  if (!csc) {
    return { ok: false, error: 'Falta o código CSC: cole o código secreto que a SEFAZ mostrou.' }
  }
  if (csc.length < 8) {
    return {
      ok: false,
      error: `O código CSC está curto demais (${csc.length} caracteres). Cole o código inteiro da SEFAZ, sem cortar.`,
    }
  }
  return { ok: true, cscId, csc }
}

type BridgeResponse = { ok: boolean; status: number; json: () => Promise<unknown> }
export type BridgeFetch = (path: string, init?: RequestInit) => Promise<BridgeResponse>

export type SaveNfceCscResult =
  | { ok: true; cscId: string; message: string }
  | { ok: false; message: string }

export async function saveNfceCscLocal(
  bridgeFetch: BridgeFetch,
  cscIdRaw: string,
  cscRaw: string,
  environment: 'homologacao' | 'producao' = 'producao',
): Promise<SaveNfceCscResult> {
  const validation = validateNfceCsc(cscIdRaw, cscRaw)
  if (!validation.ok) return { ok: false, message: validation.error }
  let response: BridgeResponse
  try {
    response = await bridgeFetch('/fiscal/nfce/csc/configure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cscId: validation.cscId, csc: validation.csc, environment }),
    })
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error
        ? error.message
        : 'Não foi possível falar com o aplicativo desktop para salvar o CSC.',
    }
  }
  let result: { success?: boolean; cscId?: string; error?: string } = {}
  try {
    result = (await response.json()) as typeof result
  } catch {
    return {
      ok: false,
      message: `O aplicativo desktop respondeu de forma inesperada (HTTP ${response.status}) ao salvar o CSC. Feche e abra o SuperMarket e tente de novo.`,
    }
  }
  if (!response.ok || !result.success) {
    return {
      ok: false,
      message: result.error || `Não foi possível salvar o CSC neste computador (HTTP ${response.status}).`,
    }
  }
  return {
    ok: true,
    cscId: result.cscId || validation.cscId,
    message: `CSC de ${environment} salvo com sucesso neste computador (ID ${result.cscId || validation.cscId}).`,
  }
}
