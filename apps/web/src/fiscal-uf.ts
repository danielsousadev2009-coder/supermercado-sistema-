// UF, código IBGE e prontidão da NFC-e — lógica pura e testável.
// A UF da loja tem fonte única (cadastro do emitente) e é escolhida numa
// lista: impossível salvar "55" (modelo de nota) no lugar de "MA".

export const BRAZIL_UFS = [
  { code: 'AC', name: 'Acre' }, { code: 'AL', name: 'Alagoas' },
  { code: 'AP', name: 'Amapá' }, { code: 'AM', name: 'Amazonas' },
  { code: 'BA', name: 'Bahia' }, { code: 'CE', name: 'Ceará' },
  { code: 'DF', name: 'Distrito Federal' }, { code: 'ES', name: 'Espírito Santo' },
  { code: 'GO', name: 'Goiás' }, { code: 'MA', name: 'Maranhão' },
  { code: 'MT', name: 'Mato Grosso' }, { code: 'MS', name: 'Mato Grosso do Sul' },
  { code: 'MG', name: 'Minas Gerais' }, { code: 'PA', name: 'Pará' },
  { code: 'PB', name: 'Paraíba' }, { code: 'PR', name: 'Paraná' },
  { code: 'PE', name: 'Pernambuco' }, { code: 'PI', name: 'Piauí' },
  { code: 'RJ', name: 'Rio de Janeiro' }, { code: 'RN', name: 'Rio Grande do Norte' },
  { code: 'RS', name: 'Rio Grande do Sul' }, { code: 'RO', name: 'Rondônia' },
  { code: 'RR', name: 'Roraima' }, { code: 'SC', name: 'Santa Catarina' },
  { code: 'SP', name: 'São Paulo' }, { code: 'SE', name: 'Sergipe' },
  { code: 'TO', name: 'Tocantins' },
] as const

export type BrazilUf = (typeof BRAZIL_UFS)[number]['code']

export function isValidUf(value: string | null | undefined): value is BrazilUf {
  return BRAZIL_UFS.some(uf => uf.code === String(value || '').trim().toUpperCase())
}

export type ResolvedUf = {
  uf: BrazilUf
  /** Valor salvo que não é UF (ex.: "55"); vazio quando estava certo ou vazio. */
  invalidSavedValue: string
}

// Vazio ou inválido cai no padrão MA, mas o valor errado é devolvido para a
// tela avisar junto ao campo e a pessoa confirmar salvando.
export function resolveUf(value: string | null | undefined, fallback: BrazilUf = 'MA'): ResolvedUf {
  const raw = String(value || '').trim().toUpperCase()
  if (isValidUf(raw)) return { uf: raw, invalidSavedValue: '' }
  return { uf: fallback, invalidSavedValue: raw }
}

export function validateIbgeCode(value: string | null | undefined): string {
  const code = String(value || '').replace(/\D/g, '')
  if (!code) return 'Falta o código IBGE do município (7 números).'
  if (code.length !== 7) {
    return `O código IBGE tem 7 números; você digitou ${code.length}. Confira e complete.`
  }
  return ''
}

export const NFCE_MAX_SERIES = 999
export const NFCE_MAX_NUMBER = 999_999_999

export const UF_IBGE_CODES: Record<string, string> = {
  RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17',
  MA: '21', PI: '22', CE: '23', RN: '24', PB: '25', PE: '26', AL: '27',
  SE: '28', BA: '29', MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41',
  SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53',
}

// O codigo IBGE do municipio comeca com o codigo da UF (MA = 21...).
export function ibgeMatchesUf(ibgeCode: string | null | undefined, uf: string | null | undefined): boolean {
  const code = String(ibgeCode || '').replace(/\D/g, '')
  const ufCode = UF_IBGE_CODES[String(uf || '').trim().toUpperCase()]
  return Boolean(ufCode) && code.length === 7 && code.slice(0, 2) === ufCode
}

function normalizeCity(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
}

// Só sugere onde temos certeza; para outras cidades, nada é inventado.
export function suggestIbgeCode(city: string, uf: string): string {
  if (normalizeCity(city) === 'acailandia' && uf.trim().toUpperCase() === 'MA') {
    return '2100055'
  }
  return ''
}

export type NfceReadinessItem = { label: string; ok: boolean; detail: string }

// CRT compativel com o regime tributario salvo. MEI (CRT 4) nao e suportado
// pelo gerador atual; Simples = 1/2; presumido/real = 3.
export function crtMatchesTaxRegime(
  crt: string | number | null | undefined,
  taxRegime: string | null | undefined,
): { ok: boolean; detail: string } {
  const crtValue = String(crt ?? '').trim()
  const regime = String(taxRegime || '').trim()
  if (!regime) {
    return { ok: false, detail: 'Selecione o regime tributário da loja na etapa 1 e salve.' }
  }
  if (regime === 'mei') {
    return { ok: false, detail: 'MEI usa CRT 4, não suportado nesta versão. Confirme o regime com o contador.' }
  }
  if (!['1', '2', '3'].includes(crtValue)) {
    return { ok: false, detail: 'Selecione o CRT confirmado pelo contador na etapa 1 e salve.' }
  }
  if (regime === 'simples' && !['1', '2'].includes(crtValue)) {
    return { ok: false, detail: `CRT ${crtValue} não combina com Simples Nacional (use 1 ou 2, conforme o contador).` }
  }
  if (['presumido', 'real'].includes(regime) && crtValue !== '3') {
    return { ok: false, detail: `CRT ${crtValue} não combina com o regime da loja (use 3, conforme o contador).` }
  }
  return { ok: true, detail: `CRT ${crtValue} salvo, compatível com o regime da loja.` }
}

// Checklist de prontidao: so fica verde com valores SALVOS (nao digitados),
// endereco completo, CRT, IBGE compativel com a UF, CSC do ambiente,
// emissao habilitada no ambiente e nenhuma alteracao pendente de salvar.
export function buildNfceReadiness(input: {
  /** Cadastro salvo completo: razao social, CNPJ, IE, endereco inteiro, CEP. */
  storeDataOk: boolean
  uf: string
  hasCertificate: boolean
  cscConfigured: boolean
  /** CSC legado sem ambiente: configurado, mas precisa conferir/salvar por ambiente. */
  cscSharedLegacy?: boolean
  connectionTested: boolean
  /** Valores SALVOS (banco/desktop), nunca o que esta sendo digitado. */
  ibgeCode?: string
  nfceSeries?: string
  nfceNextNumber?: string
  crt?: string
  taxRegime?: string
  /** Configuracao fiscal salva no banco (CRT/IBGE/UF/numeracao do ambiente). */
  configurationSaved?: boolean
  /** Existe digitacao diferente do salvo: emitir esta bloqueado. */
  unsavedChanges?: boolean
  enabledInEnvironment?: boolean
  environmentLabel?: string
}): NfceReadinessItem[] {
  const ufOk = isValidUf(input.uf)
  const ufLabel = input.uf.trim().toUpperCase()
  const ibgeError = input.ibgeCode === undefined ? '' : validateIbgeCode(input.ibgeCode)
  const ibgeUfOk = input.ibgeCode === undefined || ibgeError
    ? null
    : ibgeMatchesUf(input.ibgeCode, input.uf)
  const series = Number(input.nfceSeries)
  const nextNumber = Number(input.nfceNextNumber)
  const numberingOk = input.nfceSeries === undefined
    ? null
    : Number.isInteger(series) && series >= 1 && series <= NFCE_MAX_SERIES &&
      Number.isInteger(nextNumber) && nextNumber >= 1 && nextNumber <= NFCE_MAX_NUMBER
  const crt = crtMatchesTaxRegime(input.crt, input.taxRegime)
  const environmentLabel = input.environmentLabel || 'ambiente selecionado'
  return [
    {
      label: 'Dados da loja',
      ok: input.storeDataOk,
      detail: input.storeDataOk
        ? 'Cadastro salvo completo, com endereço inteiro.'
        : 'Confira a etapa 1 (razão social, CNPJ, IE, logradouro, número, bairro, município e CEP) e salve.',
    },
    {
      label: 'UF válida',
      ok: ufOk,
      detail: ufOk ? `UF da loja: ${ufLabel}.` : 'Escolha a UF na lista da etapa 1 e salve.',
    },
    ...(input.ibgeCode === undefined ? [] : [{
      label: 'Código IBGE do município',
      ok: !ibgeError && ibgeUfOk === true,
      detail: ibgeError ||
        (ibgeUfOk
          ? `Código IBGE salvo: ${input.ibgeCode.replace(/\D/g, '')}, compatível com ${ufLabel}.`
          : `O código IBGE ${input.ibgeCode.replace(/\D/g, '')} não é de um município de ${ufLabel || 'UF inválida'} (deveria começar com ${UF_IBGE_CODES[ufLabel] || '??'}). Confira na etapa 1.`),
    }]),
    {
      label: 'CRT da loja',
      ok: crt.ok,
      detail: crt.detail,
    },
    {
      label: 'Configuração salva',
      ok: input.configurationSaved === true && input.unsavedChanges !== true,
      detail: input.unsavedChanges
        ? 'Há alterações digitadas e não salvas. Salve antes de emitir; a emissão usa os valores salvos.'
        : input.configurationSaved
          ? 'Valores salvos conferidos (a emissão não usa o que está só digitado).'
          : 'Salve os dados fiscais da loja na etapa 1.',
    },
    {
      label: 'Certificado A1',
      ok: input.hasCertificate,
      detail: input.hasCertificate
        ? 'Certificado válido neste computador.'
        : 'Configure o certificado na etapa 2.',
    },
    {
      label: 'CSC salvo',
      ok: input.cscConfigured && input.cscSharedLegacy !== true,
      detail: input.cscSharedLegacy
        ? `CSC salvo em versão antiga, sem ambiente. Confira se ele é de ${environmentLabel} e salve de novo neste ambiente; o CSC é diferente em homologação e produção.`
        : input.cscConfigured
          ? `CSC de ${environmentLabel} guardado neste computador.`
          : `Cole o CSC ID e o código CSC de ${environmentLabel} e clique em salvar.`,
    },
    ...(numberingOk === null ? [] : [{
      label: 'Série e próximo número',
      ok: numberingOk,
      detail: numberingOk
        ? `Série ${series}, próximo número ${nextNumber} em ${environmentLabel}. Confira com o contador.`
        : `Confira a série (1 a ${NFCE_MAX_SERIES}) e o próximo número (1 a ${NFCE_MAX_NUMBER}) de ${environmentLabel}.`,
    }]),
    {
      label: 'Emissão habilitada',
      ok: input.enabledInEnvironment === true,
      detail: input.enabledInEnvironment
        ? `Emissão habilitada em ${environmentLabel}.`
        : `Clique em "Habilitar emissão NFC-e em ${environmentLabel}" depois de conferir série e número com o contador.`,
    },
    {
      label: 'Teste de conexão com a SEFAZ',
      ok: input.connectionTested,
      detail: input.connectionTested
        ? 'A SEFAZ respondeu ao teste neste ambiente, UF e certificado.'
        : 'Clique em "Testar conexão SEFAZ NFC-e" (o teste vale só para o ambiente, UF e A1 atuais).',
    },
  ]
}
