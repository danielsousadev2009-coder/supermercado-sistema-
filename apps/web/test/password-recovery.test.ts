import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  parseRecoveryLink,
  recoveryErrorMessage,
  recoveryRedirectUrl,
  validateNewPassword,
} from '../src/password-recovery.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const app = fs.readFileSync(path.join(here, '..', 'src', 'App.tsx'), 'utf8')

test('redirect usa a origem no navegador e a URL pública no desktop', () => {
  assert.equal(
    recoveryRedirectUrl({ protocol: 'https:', origin: 'https://supermercado-sistema.vercel.app' }),
    'https://supermercado-sistema.vercel.app/',
  )
  assert.equal(
    recoveryRedirectUrl({ protocol: 'http:', origin: 'http://localhost:5173' }),
    'http://localhost:5173/',
  )
  assert.equal(
    recoveryRedirectUrl({ protocol: 'file:', origin: 'null' }),
    'https://supermercado-sistema.vercel.app/',
  )
})

test('link de recuperação e link expirado são reconhecidos', () => {
  assert.deepEqual(
    parseRecoveryLink('#access_token=x&type=recovery'),
    { kind: 'recovery' },
  )
  assert.deepEqual(parseRecoveryLink(''), { kind: 'none' })
  const expired = parseRecoveryLink('#error=access_denied&error_code=otp_expired')
  assert.equal(expired.kind, 'error')
  if (expired.kind === 'error') assert.match(expired.message, /expirou/)
})

test('validação da nova senha', () => {
  assert.match(validateNewPassword('curta', 'curta') || '', /pelo menos 8/)
  assert.match(validateNewPassword('senha-longa', 'outra-senha') || '', /não confere/)
  assert.equal(validateNewPassword('senha-longa', 'senha-longa'), null)
})

test('erros viram mensagens claras em pt-BR', () => {
  assert.match(recoveryErrorMessage({ message: 'Email rate limit exceeded' }), /Muitas tentativas/)
  assert.match(recoveryErrorMessage({ message: 'New password should be different from the old password' }), /diferente da senha atual/)
  assert.match(recoveryErrorMessage({ message: 'Token has expired' }), /expirou/)
})

test('tela de login tem esqueci minha senha e fluxo completo', () => {
  assert.match(app, /Esqueci minha senha/)
  assert.match(app, /resetPasswordForEmail/)
  assert.match(app, /PASSWORD_RECOVERY/)
  assert.match(app, /Definir nova senha/)
  assert.match(app, /Senha alterada com sucesso/)
  assert.match(app, /updateUser\(\{ password \}\)/)
})
