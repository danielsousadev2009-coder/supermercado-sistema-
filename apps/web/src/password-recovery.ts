// Redefinição de senha (Supabase Auth).
// O link do e-mail volta para o app web com type=recovery no hash; no
// desktop Electron (file://) o pedido usa a URL pública, porque o link
// do e-mail abre no navegador.

export const PASSWORD_MIN_LENGTH = 8
export const PUBLIC_APP_URL = 'https://supermercado-sistema.vercel.app'

export function recoveryRedirectUrl(location: { protocol: string; origin: string }): string {
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    return `${location.origin}/`
  }
  return `${PUBLIC_APP_URL}/`
}

export type RecoveryLinkState =
  | { kind: 'none' }
  | { kind: 'recovery' }
  | { kind: 'error'; message: string }

export function parseRecoveryLink(hash: string, search = ''): RecoveryLinkState {
  const hashParams = new URLSearchParams(hash.replace(/^#/, ''))
  const searchParams = new URLSearchParams(search.replace(/^\?/, ''))
  const errorCode = hashParams.get('error_code') || searchParams.get('error_code')
  const error = hashParams.get('error') || searchParams.get('error')
  if (errorCode || error) {
    return {
      kind: 'error',
      message: errorCode === 'otp_expired'
        ? 'Este link de redefinição expirou ou já foi usado. Peça um novo link em "Esqueci minha senha".'
        : 'Não foi possível validar este link de redefinição. Peça um novo link em "Esqueci minha senha".',
    }
  }
  if (hashParams.get('type') === 'recovery' || searchParams.get('type') === 'recovery') {
    return { kind: 'recovery' }
  }
  return { kind: 'none' }
}

export function validateNewPassword(password: string, confirmation: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `A nova senha precisa ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`
  }
  if (password !== confirmation) {
    return 'A confirmação não confere com a nova senha.'
  }
  return null
}

export function recoveryErrorMessage(error: { message?: string } | null | undefined): string {
  const message = error?.message || ''
  if (/rate limit|too many/i.test(message)) {
    return 'Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente de novo.'
  }
  if (/same.*password|different from the old/i.test(message)) {
    return 'A nova senha precisa ser diferente da senha atual.'
  }
  if (/weak|at least|characters/i.test(message)) {
    return `Senha fraca ou curta demais. Use pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`
  }
  if (/expired|invalid.*token|otp/i.test(message)) {
    return 'Este link expirou ou já foi usado. Peça um novo link em "Esqueci minha senha".'
  }
  return 'Não foi possível concluir. Confira os dados e tente de novo.'
}
