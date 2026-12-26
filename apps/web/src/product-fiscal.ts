// Parte fiscal simples do cadastro de produto (nome + valor bastam para
// cadastrar; o fiscal e opcional aqui e nunca trava o cadastro).
// Produto que ja esta na loja, sem fornecedor/nota: Daniel so tem nome e
// valor. Se ele preencher o fiscal, salva como perfil NAO confirmado;
// producao continua exigindo confirmacao do contador (regra C10).

import type { FieldCheck } from './fiscal-field-checks.ts'

export type ProductFiscalForm = {
  ncm: string
  cfop: string
  origin: string
  icmsCode: string
  icmsRate: string
  pisCst: string
  pisRate: string
  cofinsCst: string
  cofinsRate: string
  cestApplicable: '' | 'yes' | 'no'
  cest: string
}

export const emptyProductFiscalForm = (): ProductFiscalForm => ({
  ncm: '',
  cfop: '',
  origin: '',
  icmsCode: '',
  icmsRate: '',
  pisCst: '',
  pisRate: '',
  cofinsCst: '',
  cofinsRate: '',
  cestApplicable: '',
  cest: '',
})

// Padrao comum de venda no Simples Nacional, so como ponto de partida
// explicito (botao na tela): nada disso e confirmacao do contador e o
// NCM continua sendo do produto, digitado a parte.
export function simplesNacionalFiscalSuggestion(
  current: ProductFiscalForm,
): ProductFiscalForm {
  return {
    ...current,
    cfop: current.cfop || '5102',
    origin: current.origin || '0',
    icmsCode: current.icmsCode || '102',
    pisCst: current.pisCst || '07',
    cofinsCst: current.cofinsCst || '07',
    cestApplicable: current.cestApplicable || 'no',
  }
}

type FiscalProfileLike = {
  ncm?: string | null
  cest?: string | null
  cest_applicable?: boolean | null
  cfop?: string | null
  origin?: string | null
  icms?: Record<string, unknown> | null
  pis?: Record<string, unknown> | null
  cofins?: Record<string, unknown> | null
} | null | undefined

function groupField(
  group: Record<string, unknown> | null | undefined,
  keys: string[],
): string {
  for (const key of keys) {
    const value = group?.[key]
    if (value !== undefined && value !== null && value !== '') return String(value)
  }
  return ''
}

export function productFiscalFormFromProfile(
  profile: FiscalProfileLike,
): ProductFiscalForm {
  if (!profile) return emptyProductFiscalForm()
  return {
    ncm: profile.ncm || '',
    cfop: profile.cfop || '',
    origin: profile.origin || '',
    icmsCode: groupField(profile.icms, ['csosn', 'cst']),
    icmsRate: groupField(profile.icms, ['aliquotaCreditoSN', 'aliquota']),
    pisCst: groupField(profile.pis, ['cst']),
    pisRate: groupField(profile.pis, ['aliquota']),
    cofinsCst: groupField(profile.cofins, ['cst']),
    cofinsRate: groupField(profile.cofins, ['aliquota']),
    cestApplicable: profile.cest_applicable === true
      ? 'yes'
      : profile.cest_applicable === false
        ? 'no'
        : '',
    cest: profile.cest || '',
  }
}

export function productFiscalHasInput(form: ProductFiscalForm): boolean {
  return Object.values(form).some(value => String(value).trim() !== '')
}

export function productFiscalChanged(
  form: ProductFiscalForm,
  profile: FiscalProfileLike,
): boolean {
  if (!productFiscalHasInput(form)) return false
  const initial = productFiscalFormFromProfile(profile)
  return (Object.keys(form) as Array<keyof ProductFiscalForm>)
    .some(key => form[key].trim() !== initial[key].trim())
}

// CFOPs de saida aceitos na NFC-e modelo 65 (venda ao consumidor, operacao
// interna). Fora desta lista a SEFAZ rejeita; barrar aqui, com mensagem
// local, evita reservar numeracao para uma nota condenada. Espelhado no
// builder do desktop (apps/desktop/src/fiscal.cjs).
export const NFCE_ACCEPTED_CFOPS: ReadonlySet<string> = (() => {
  const accepted = new Set<string>()
  const range = (from: number, to: number) => {
    for (let cfop = from; cfop <= to; cfop++) accepted.add(String(cfop))
  }
  range(5101, 5106); range(5109, 5125); range(5129, 5130)
  range(5152, 5167); range(5171, 5199)
  range(5201, 5202); range(5209, 5212); range(5215, 5249); range(5251, 5299)
  ;[5401, 5402, 5403, 5405].forEach(cfop => accepted.add(String(cfop)))
  range(5501, 5599); range(5652, 5699); range(5901, 5949)
  return accepted
})()

export function isAcceptedNfceCfop(cfop: string): boolean {
  return NFCE_ACCEPTED_CFOPS.has(String(cfop || '').replace(/\D/g, ''))
}

// CSOSN 500 (ICMS cobrado antes por ST) so combina com estes CFOPs.
export const CSOSN_500_CFOPS = ['5405', '5656', '5667', '5910'] as const

// CSOSN proibidos na NFC-e 65 (rejeicao 383): 101/201/202/203.
export const NFCE_FORBIDDEN_CSOSN = ['101', '201', '202', '203'] as const

const ok = (message: string): FieldCheck => ({ ok: true, message })
const erro = (message: string): FieldCheck => ({ ok: false, message })
const digits = (value: string) => value.replace(/\D/g, '')

// Campo vazio esta certo aqui: fiscal e opcional no cadastro. Preenchido,
// confere o formato na hora, enquanto digita.
export function checkNcm(value: string): FieldCheck {
  const ncm = digits(value)
  if (!ncm) return ok('NCM opcional no cadastro; necessário para emitir a NFC-e.')
  if (ncm.length !== 8) return erro(`NCM tem 8 números; você digitou ${ncm.length}.`)
  return ok(`NCM certo: ${ncm}.`)
}

export function checkCfop(value: string): FieldCheck {
  const cfop = digits(value)
  if (!cfop) return ok('CFOP opcional no cadastro; venda na loja costuma ser 5102.')
  if (cfop.length !== 4) return erro(`CFOP tem 4 números; você digitou ${cfop.length}.`)
  if (!cfop.startsWith('5')) {
    return erro('Para NFC-e de venda dentro do estado, o CFOP começa com 5 (ex.: 5102).')
  }
  return ok(`CFOP certo: ${cfop}.`)
}

export function checkCest(value: string, applicable: '' | 'yes' | 'no'): FieldCheck {
  const cest = digits(value)
  if (applicable === 'no') return ok('CEST não aplicável a este produto.')
  if (!cest) {
    return applicable === 'yes'
      ? erro('Falta o CEST (7 números), pois ele é aplicável a este produto.')
      : ok('CEST opcional aqui; o contador confirma se é aplicável.')
  }
  if (cest.length !== 7) return erro(`CEST tem 7 números; você digitou ${cest.length}.`)
  return ok(`CEST certo: ${cest}.`)
}

export function checkFiscalRate(value: string, label: string): FieldCheck {
  const raw = value.trim().replace(',', '.')
  if (!raw) return ok(`${label} opcional aqui; preencha se o contador indicar.`)
  const rate = Number(raw)
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    return erro(`${label} inválida: use um número de 0 a 100 (ex.: 1,25).`)
  }
  return ok(`${label} certa: ${rate}%.`)
}

// Erros que impedem salvar O PERFIL (nunca o produto): formato errado
// digitado de proposito. Vazio nao e erro.
export function productFiscalErrors(form: ProductFiscalForm, crt = '1'): string[] {
  const errors: string[] = []
  const checks: Array<[string, FieldCheck]> = [
    ['NCM', checkNcm(form.ncm)],
    ['CFOP', checkCfop(form.cfop)],
    ['CEST', checkCest(form.cest, form.cestApplicable)],
    ['Alíquota ICMS', checkFiscalRate(form.icmsRate, 'Alíquota ICMS')],
    ['Alíquota PIS', checkFiscalRate(form.pisRate, 'Alíquota PIS')],
    ['Alíquota COFINS', checkFiscalRate(form.cofinsRate, 'Alíquota COFINS')],
  ]
  for (const [label, check] of checks) {
    if (!check.ok) errors.push(`${label}: ${check.message}`)
  }
  if (form.origin && !/^[0-8]$/.test(form.origin)) {
    errors.push('Origem da mercadoria: escolha um código de 0 a 8.')
  }
  if (form.icmsCode && !/^\d{2,3}$/.test(form.icmsCode)) {
    errors.push('CSOSN/CST do ICMS: confira o código com o contador.')
  }
  // CRT 2 (Simples, excesso de sublimite) e CRT 3 usam CST de 2 digitos;
  // so o CRT 1 usa CSOSN. Perfil gravado com CSOSN nao emite: apontar aqui.
  if (crt !== '1' && /^\d{3}$/.test(form.icmsCode)) {
    errors.push(
      `CRT ${crt} usa CST do ICMS (2 dígitos), não CSOSN (${form.icmsCode}). ` +
      'Confirme o CST com o contador antes de salvar o perfil.')
  }
  if (crt === '1' && /^\d{2}$/.test(form.icmsCode)) {
    errors.push(
      `CRT 1 (Simples Nacional) usa CSOSN (3 dígitos), não CST (${form.icmsCode}). ` +
      'Confirme o CSOSN com o contador antes de salvar o perfil.')
  }
  if ((NFCE_FORBIDDEN_CSOSN as readonly string[]).includes(form.icmsCode)) {
    errors.push(
      `CSOSN ${form.icmsCode} não é permitido na NFC-e modelo 65 (rejeição 383 da SEFAZ). ` +
      'Confirme com o contador um CSOSN aceito na NFC-e (ex.: 102, 500 ou 900).')
  }
  const cfopDigits = digits(form.cfop)
  if (cfopDigits.length === 4 && !isAcceptedNfceCfop(cfopDigits)) {
    errors.push(
      `CFOP ${cfopDigits} não é aceito na NFC-e de venda ao consumidor. ` +
      'Confira o CFOP de venda com o contador (ex.: 5102, ou 5405 para ST).')
  }
  if (form.icmsCode === '500' && cfopDigits.length === 4 &&
      !(CSOSN_500_CFOPS as readonly string[]).includes(cfopDigits)) {
    errors.push(
      `CSOSN 500 (ICMS cobrado antes por substituição tributária) exige CFOP ` +
      `${CSOSN_500_CFOPS.join(', ')}; o CFOP informado é ${cfopDigits}.`)
  }
  for (const [label, cst] of [['PIS', form.pisCst], ['COFINS', form.cofinsCst]] as const) {
    if (cst && !/^\d{2}$/.test(cst)) errors.push(`CST do ${label}: deve ter 2 números.`)
  }
  return errors
}

function rateValue(value: string): number | null {
  const raw = value.trim().replace(',', '.')
  if (!raw) return null
  const rate = Number(raw)
  return Number.isFinite(rate) ? rate : null
}

function taxGroup(
  codeKey: 'cst' | 'csosn',
  code: string,
  rate: string,
  rateKey = 'aliquota',
): Record<string, unknown> | null {
  const group: Record<string, unknown> = {}
  if (code) group[codeKey] = code
  const parsed = rateValue(rate)
  if (parsed !== null) group[rateKey] = parsed
  return Object.keys(group).length ? group : null
}

// Payload do perfil a partir do formulario simples. Preserva grupos
// avancados ja existentes (ST, IPI etc.) e sempre grava NAO confirmado:
// editar o fiscal derruba a confirmacao anterior do contador.
export function productFiscalProfilePayload(
  form: ProductFiscalForm,
  productId: string,
  crt: string,
  existing?: Record<string, unknown> | null,
  confirmedBy?: string | null,
): Record<string, unknown> {
  const usesCsosn = crt === '1'
  const icmsRateKey = form.icmsCode === '101' ? 'aliquotaCreditoSN' : 'aliquota'
  const { updated_at: _updatedAt, ...preserved } = existing || {}
  return {
    ...preserved,
    product_id: productId,
    ncm: digits(form.ncm) || null,
    cfop: digits(form.cfop) || null,
    origin: form.origin || null,
    cest_applicable: form.cestApplicable === ''
      ? null
      : form.cestApplicable === 'yes',
    cest: form.cestApplicable === 'no' ? null : digits(form.cest) || null,
    icms: taxGroup(usesCsosn ? 'csosn' : 'cst', form.icmsCode, form.icmsRate, icmsRateKey),
    pis: taxGroup('cst', form.pisCst, form.pisRate),
    cofins: taxGroup('cst', form.cofinsCst, form.cofinsRate),
    // Sem confirmedBy explicito grava NAO confirmado (catalogo, CSV e
    // edicao comum nunca auto-confirmam); com ele, registra quem revisou.
    tax_confirmed_by: confirmedBy || null,
    tax_confirmed_at: confirmedBy ? new Date().toISOString() : null,
  }
}
