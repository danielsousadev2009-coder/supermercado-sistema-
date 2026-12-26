// Conferência em tempo real dos campos fiscais: enquanto a pessoa digita,
// cada campo mostra na hora se está certo ou o erro exato, sem precisar
// salvar ou clicar para conferir. Lógica pura e testável.

import { ibgeMatchesUf, isValidUf, NFCE_MAX_NUMBER, UF_IBGE_CODES, validateIbgeCode } from './fiscal-uf.ts'
import { normalizeCscCode, normalizeCscId } from './nfce-csc.ts'

export type FieldCheck = { ok: boolean; message: string }

const ok = (message: string): FieldCheck => ({ ok: true, message })
const erro = (message: string): FieldCheck => ({ ok: false, message })

function digits(value: string | null | undefined): string {
  return String(value || '').replace(/\D/g, '')
}

export function checkUf(value: string | null | undefined): FieldCheck {
  const uf = String(value || '').trim().toUpperCase()
  if (!uf) return erro('Falta a UF da loja: escolha na lista.')
  if (!isValidUf(uf)) {
    return erro(`"${uf}" não é uma UF. Escolha o estado na lista (ex.: MA).`)
  }
  return ok(`UF certa: ${uf}.`)
}

export function checkIbge(
  value: string | null | undefined,
  uf?: string | null,
): FieldCheck {
  const error = validateIbgeCode(value)
  if (error) return erro(error)
  if (uf && isValidUf(uf) && !ibgeMatchesUf(value, uf)) {
    const ufLabel = uf.trim().toUpperCase()
    return erro(
      `Esse código IBGE não é de ${ufLabel}: município de ${ufLabel} começa com ` +
      `${UF_IBGE_CODES[ufLabel]}. Confira o código do município da loja.`,
    )
  }
  return ok(`Código IBGE certo: ${digits(value)}.`)
}

function validCnpjDigits(cnpj: string): boolean {
  if (cnpj.length !== 14 || /^(\d)\1+$/.test(cnpj)) return false
  const weights1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
  const weights2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
  let sum = 0
  for (let index = 0; index < 12; index++) sum += Number(cnpj[index]) * weights1[index]
  let digit = 11 - (sum % 11)
  if (digit >= 10) digit = 0
  if (digit !== Number(cnpj[12])) return false
  sum = 0
  for (let index = 0; index < 13; index++) sum += Number(cnpj[index]) * weights2[index]
  digit = 11 - (sum % 11)
  if (digit >= 10) digit = 0
  return digit === Number(cnpj[13])
}

export function checkCnpj(value: string | null | undefined): FieldCheck {
  const cnpj = digits(value)
  if (!cnpj) return erro('Falta o CNPJ da loja (14 números).')
  if (cnpj.length !== 14) {
    return erro(`O CNPJ tem 14 números; você digitou ${cnpj.length}. Continue digitando.`)
  }
  if (!validCnpjDigits(cnpj)) {
    return erro('CNPJ completo, mas o dígito verificador não confere. Confira os números digitados.')
  }
  return ok('CNPJ certo.')
}

export function checkStateRegistration(value: string | null | undefined): FieldCheck {
  const ie = String(value || '').trim()
  if (!ie) return erro('Falta a inscrição estadual da loja.')
  if (digits(ie).length < 5) {
    return erro(`Inscrição estadual curta demais (${digits(ie).length} números). Confira a inscrição da loja.`)
  }
  return ok('Inscrição estadual preenchida.')
}

export function checkCep(value: string | null | undefined): FieldCheck {
  const cep = digits(value)
  if (!cep) return erro('Falta o CEP da loja (8 números).')
  if (cep.length !== 8) {
    return erro(`O CEP tem 8 números; você digitou ${cep.length}. Continue digitando.`)
  }
  return ok('CEP certo: 8 números.')
}

export function checkNfceSeries(value: string | null | undefined): FieldCheck {
  const raw = String(value || '').trim()
  if (!raw) return erro('Falta a série da NFC-e (número de 1 a 999).')
  const series = Number(raw)
  if (!Number.isInteger(series) || series < 1 || series > 999) {
    return erro(`Série inválida: use um número inteiro de 1 a 999 (você digitou "${raw}").`)
  }
  return ok(`Série certa: ${series}.`)
}

export function checkNfceNextNumber(value: string | null | undefined): FieldCheck {
  const raw = String(value || '').trim()
  if (!raw) return erro('Falta o próximo número da NFC-e.')
  const number = Number(raw)
  if (!Number.isInteger(number) || number < 1 || number > NFCE_MAX_NUMBER) {
    return erro(
      `Próximo número inválido: use um número inteiro de 1 a ${NFCE_MAX_NUMBER} ` +
      `(você digitou "${raw}"). Confira a numeração com o contador.`,
    )
  }
  return ok(`Próximo número certo: ${number}. Confira com o contador antes de habilitar.`)
}

export function checkCscId(value: string | null | undefined): FieldCheck {
  const cscId = String(value || '').trim()
  if (!cscId) return erro('Falta o CSC ID: é o número pequeno que a SEFAZ mostrou.')
  if (!/^\d+$/.test(cscId)) {
    return erro('O CSC ID tem só números. Se colou letras, provavelmente trocou com o código CSC.')
  }
  if (cscId.length > 6) {
    return erro(
      `Esse CSC ID está comprido demais (${cscId.length} números). O ID é o número pequeno; o textão comprido vai no campo Código CSC.`,
    )
  }
  const normalized = normalizeCscId(cscId)
  if (!normalized) {
    return erro('CSC ID inválido: ele é um número de 1 a 6 dígitos, diferente de zero.')
  }
  return ok(normalized === cscId
    ? `CSC ID certo: ${normalized}.`
    : `CSC ID certo: ${normalized} (zeros à esquerda removidos).`)
}

export function checkCscCode(value: string | null | undefined): FieldCheck {
  const csc = normalizeCscCode(String(value || ''))
  if (!csc) return erro('Falta o código CSC: cole o textão secreto que a SEFAZ mostrou.')
  if (csc.length < 8) {
    return erro(`Código CSC curto demais (${csc.length} caracteres). Cole o código inteiro, sem cortar.`)
  }
  return ok(`Código CSC preenchido (${csc.length} caracteres). Agora clique em salvar.`)
}

function validCpfDigits(cpf: string): boolean {
  if (cpf.length !== 11 || /^(\d)\1+$/.test(cpf)) return false
  const digit = (length: number) => {
    let total = 0
    for (let index = 0; index < length; index += 1) {
      total += Number(cpf[index]) * (length + 1 - index)
    }
    const remainder = (total * 10) % 11
    return remainder === 10 ? 0 : remainder
  }
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10])
}

// CPF/CNPJ do consumidor (opcional): vazio esta certo; preenchido, confere
// tamanho e digito verificador enquanto digita.
export function checkConsumerDocument(value: string | null | undefined): FieldCheck {
  const document = digits(value)
  if (!document) return ok('Sem CPF/CNPJ do consumidor (opcional).')
  if (document.length < 11) {
    return erro(`CPF tem 11 números e CNPJ tem 14; você digitou ${document.length}. Continue digitando ou apague.`)
  }
  if (document.length === 11) {
    return validCpfDigits(document)
      ? ok('CPF do consumidor certo.')
      : erro('CPF completo, mas o dígito verificador não confere. Confira os números.')
  }
  if (document.length < 14) {
    return erro(`Para CNPJ faltam números: você digitou ${document.length} de 14. Para CPF são 11.`)
  }
  if (document.length > 14) {
    return erro(`Documento comprido demais (${document.length} números). CPF tem 11 e CNPJ tem 14.`)
  }
  return validCnpjDigits(document)
    ? ok('CNPJ do consumidor certo.')
    : erro('CNPJ completo, mas o dígito verificador não confere. Confira os números.')
}
