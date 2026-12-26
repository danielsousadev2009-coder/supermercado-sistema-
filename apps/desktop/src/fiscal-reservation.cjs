// Validacao de reserva fiscal no bridge (Fase 1, item 9 + A15).
//
// O bridge so emite para uma reserva real vinda do banco: a pagina envia a
// sessao Supabase do proprietario (URL, chave publishable e access token) e
// o desktop confere, via RPC get_fiscal_reservation, que documento, venda,
// totais, itens, serie/numero, ambiente, CRT e perfil confirmado conferem
// com o payload. Antes de transmitir, o XML assinado e vinculado ao
// documento via RPC attach_nfce_signed_xml (interceptador de transporte):
// se a persistencia falhar, nada sai para a SEFAZ.
//
// O access token nunca e logado nem persistido; vive so nesta requisicao.

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    .test(String(value || ''))
}

function validateSupabaseSession(session) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    return { valid: false, error: 'Sessão do banco ausente: o bridge só emite para uma reserva validada no Supabase.' }
  }
  let url
  try {
    url = new URL(String(session.url || ''))
  } catch {
    return { valid: false, error: 'URL do Supabase inválida para validar a reserva fiscal.' }
  }
  const isLocal = ['127.0.0.1', 'localhost'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) {
    return { valid: false, error: 'A validação da reserva exige Supabase via HTTPS.' }
  }
  // Nunca mandar o token da sessao para host arbitrario: so o Supabase
  // oficial (ou desenvolvimento local).
  if (!isLocal && !/^[a-z0-9-]+\.supabase\.co$/.test(url.hostname)) {
    return { valid: false, error: 'URL do Supabase fora do domínio oficial; reserva não validada.' }
  }
  if (typeof session.anonKey !== 'string' || session.anonKey.length < 20) {
    return { valid: false, error: 'Chave publishable do Supabase ausente para validar a reserva.' }
  }
  if (typeof session.accessToken !== 'string' || session.accessToken.length < 20) {
    return { valid: false, error: 'Sessão do proprietário ausente para validar a reserva fiscal.' }
  }
  return {
    valid: true,
    url: url.origin,
    anonKey: session.anonKey,
    accessToken: session.accessToken,
  }
}

async function callSupabaseRpc(session, functionName, args, fetchFn) {
  const response = await fetchFn(`${session.url}/rest/v1/rpc/${functionName}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify(args),
  })
  const text = await response.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = null }
  if (!response.ok) {
    const message = data?.message || data?.hint || `HTTP ${response.status}`
    throw new Error(`Banco recusou ${functionName}: ${message}`)
  }
  return data
}

function createSupabaseReservationClient(sessionInput, { fetchFn = globalThis.fetch } = {}) {
  const session = validateSupabaseSession(sessionInput)
  if (!session.valid) throw new Error(session.error)
  if (typeof fetchFn !== 'function') {
    throw new Error('Cliente HTTP indisponível para validar a reserva fiscal.')
  }
  return {
    async getReservation(documentId) {
      const data = await callSupabaseRpc(
        session, 'get_fiscal_reservation', { p_document_id: documentId }, fetchFn,
      )
      if (!data || typeof data !== 'object') {
        throw new Error('Reserva fiscal não encontrada no banco.')
      }
      return data
    },
    async attachSignedXml({ documentId, accessKey, signedXml, qrCode }) {
      await callSupabaseRpc(session, 'attach_fiscal_signed_xml', {
        p_document_id: documentId,
        p_access_key: accessKey,
        p_xml_signed: signedXml,
        p_qr_code: qrCode || null,
      }, fetchFn)
    },
  }
}

// Confere o payload de emissao contra a reserva do banco. Retorna
// { valid, errors[] } sem lancar, para o bridge responder 400/409 claro.
function validateReservationAgainstPayload(reservation, expected) {
  const errors = []
  const snapshot = reservation?.sale_snapshot || {}
  const sale = snapshot.sale || {}
  const items = Array.isArray(snapshot.items) ? snapshot.items : []
  const payments = Array.isArray(snapshot.payments) ? snapshot.payments : []

  if (!reservation || typeof reservation !== 'object') {
    return { valid: false, errors: ['reserva fiscal ausente'] }
  }
  if (reservation.document_id !== expected.documentId) errors.push('documento divergente da reserva')
  if (reservation.document_type !== expected.documentType) errors.push('tipo de documento divergente da reserva')
  if (reservation.environment !== expected.environment) errors.push('ambiente divergente da reserva')
  if (reservation.status !== 'transmitting') {
    errors.push(`documento fora do estado de transmissão (${reservation.status || 'desconhecido'})`)
  }
  if (Number(reservation.series) !== Number(expected.series)) errors.push('série divergente da reserva')
  if (Number(reservation.number) !== Number(expected.number)) errors.push('número divergente da reserva')
  if (String(reservation.store_cnpj || '') !== String(expected.cnpj || '').replace(/\D/g, '')) {
    errors.push('CNPJ emitente divergente da loja da reserva')
  }
  if (expected.crt !== undefined && expected.crt !== null &&
      Number(reservation.crt) !== Number(expected.crt)) {
    errors.push('CRT divergente da configuração fiscal da loja')
  }
  if (expected.accessKey && reservation.access_key &&
      reservation.access_key !== expected.accessKey) {
    errors.push('chave de acesso divergente da reserva')
  }
  if (expected.saleId && reservation.sale_id !== expected.saleId) {
    errors.push('venda divergente da reserva')
  }
  if (sale.status && sale.status !== 'completed') errors.push('venda da reserva não está concluída')
  if (expected.saleTotal !== undefined &&
      Math.abs(roundMoney(sale.total) - roundMoney(expected.saleTotal)) > 0.01) {
    errors.push('total da venda divergente da reserva')
  }
  if (expected.itemsCount !== undefined && items.length !== expected.itemsCount) {
    errors.push('quantidade de itens divergente da reserva')
  }
  if (expected.itemsTotal !== undefined) {
    const itemsTotal = items.reduce((sum, item) => sum + Number(item.total || 0), 0)
    if (Math.abs(roundMoney(itemsTotal) - roundMoney(expected.itemsTotal)) > 0.01) {
      errors.push('total dos itens divergente da reserva')
    }
  }
  if (expected.paymentsTotal !== undefined) {
    const paymentsTotal = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0)
    if (Math.abs(roundMoney(paymentsTotal) - roundMoney(expected.paymentsTotal)) > 0.01) {
      errors.push('total de pagamentos divergente da reserva')
    }
  }
  if (expected.environment === 'producao' && expected.documentType === 'nfce') {
    if (reservation.nfce_enabled !== true ||
        reservation.nfce_environment !== 'producao' ||
        reservation.nfce_authorization_mode !== 'producao' ||
        reservation.nfce_production_enabled !== true) {
      errors.push('produção NFC-e não habilitada no banco')
    }
    if (reservation.tax_confirmed !== true) {
      errors.push('perfil tributário não confirmado no banco (C10)')
    }
  }
  return { valid: errors.length === 0, errors }
}

module.exports = {
  isUuid,
  validateSupabaseSession,
  createSupabaseReservationClient,
  validateReservationAgainstPayload,
}
