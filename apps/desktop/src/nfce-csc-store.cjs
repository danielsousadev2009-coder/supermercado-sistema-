// CSC da NFC-e por ambiente (homologacao x producao), guardado criptografado
// no computador da loja. Logica pura e testavel: o main.cjs so le/escreve o
// arquivo cifrado; aqui ficam validacao, normalizacao e migracao do formato
// antigo (versao 1: um CSC unico, sem ambiente).
//
// O CSC da SEFAZ e diferente por ambiente. O formato antigo nao dizia de qual
// ambiente era o CSC salvo, entao ele continua valendo como "legado
// compartilhado" (com aviso explicito na tela) ate a pessoa salvar o CSC de
// cada ambiente; ao salvar um ambiente, o legado passa a valer so para o
// outro, e some quando os dois ambientes tiverem CSC proprio.

const CSC_ENVIRONMENTS = ['homologacao', 'producao']

// CSC ID: 1 a 6 digitos, diferente de zero, sem zeros a esquerda
// (a SEFAZ mostra '000002'; o cIdToken/QR Code usa '2').
function normalizeCscId(value) {
  const raw = String(value ?? '').trim()
  if (!/^\d{1,6}$/.test(raw)) return null
  const normalized = raw.replace(/^0+(?=\d)/, '')
  return normalized === '0' ? null : normalized
}

function assertCscEnvironment(environment) {
  if (!CSC_ENVIRONMENTS.includes(environment)) {
    throw new Error('Informe o ambiente do CSC: homologacao ou producao.')
  }
  return environment
}

function otherEnvironment(environment) {
  return environment === 'producao' ? 'homologacao' : 'producao'
}

function validEntry(entry) {
  if (!entry || typeof entry !== 'object') return null
  const cscId = normalizeCscId(entry.cscId)
  const csc = typeof entry.csc === 'string' ? entry.csc.replace(/\s+/g, '') : ''
  if (!cscId || csc.length < 8) return null
  return { cscId, csc }
}

// Aceita v1 ({version:1,cscId,csc}) e v2 ({version:2,environments,legacy}).
// Retorna sempre o formato v2 normalizado em memoria.
function parseCscStore(parsed) {
  const store = { version: 2, environments: {}, legacy: null }
  if (!parsed || typeof parsed !== 'object') return store
  if (parsed.version === 1) {
    const entry = validEntry(parsed)
    if (entry) store.legacy = { ...entry, appliesTo: 'both' }
    return store
  }
  if (parsed.version === 2) {
    for (const environment of CSC_ENVIRONMENTS) {
      const entry = validEntry(parsed.environments?.[environment])
      if (entry) store.environments[environment] = entry
    }
    const legacy = validEntry(parsed.legacy)
    if (legacy) {
      const appliesTo = ['both', ...CSC_ENVIRONMENTS].includes(parsed.legacy.appliesTo)
        ? parsed.legacy.appliesTo
        : 'both'
      store.legacy = { ...legacy, appliesTo }
    }
  }
  return store
}

function getCscForEnvironment(storeInput, environment) {
  assertCscEnvironment(environment)
  const store = parseCscStore(storeInput)
  const own = store.environments[environment]
  if (own) return { ...own, environment, sharedLegacy: false }
  if (store.legacy &&
      (store.legacy.appliesTo === 'both' || store.legacy.appliesTo === environment)) {
    return {
      cscId: store.legacy.cscId,
      csc: store.legacy.csc,
      environment,
      sharedLegacy: true,
    }
  }
  return null
}

function setCscForEnvironment(storeInput, environment, { cscId, csc } = {}) {
  assertCscEnvironment(environment)
  const normalizedId = normalizeCscId(cscId)
  if (!normalizedId) {
    throw new Error(
      'Informe o CSC ID válido: número de 1 a 6 dígitos, diferente de zero ' +
      '(zeros à esquerda são removidos).',
    )
  }
  const normalizedCsc = typeof csc === 'string' ? csc.replace(/\s+/g, '') : ''
  if (normalizedCsc.length < 8) {
    throw new Error('Informe o código CSC válido, com pelo menos 8 caracteres.')
  }
  const store = parseCscStore(storeInput)
  store.environments[environment] = { cscId: normalizedId, csc: normalizedCsc }
  if (store.legacy) {
    if (store.environments[otherEnvironment(environment)]) {
      // Os dois ambientes ja tem CSC proprio: o legado nao e mais necessario.
      store.legacy = null
    } else if (store.legacy.appliesTo === 'both') {
      // O legado passa a valer so para o outro ambiente, ate ele ser salvo.
      store.legacy = { ...store.legacy, appliesTo: otherEnvironment(environment) }
    } else if (store.legacy.appliesTo === environment) {
      store.legacy = null
    }
  }
  return store
}

function clearCscForEnvironment(storeInput, environment) {
  assertCscEnvironment(environment)
  const store = parseCscStore(storeInput)
  delete store.environments[environment]
  if (store.legacy &&
      (store.legacy.appliesTo === 'both' || store.legacy.appliesTo === environment)) {
    store.legacy = null
  }
  return store
}

function cscStoreIsEmpty(storeInput) {
  const store = parseCscStore(storeInput)
  return !store.legacy && Object.keys(store.environments).length === 0
}

module.exports = {
  CSC_ENVIRONMENTS,
  normalizeCscId,
  assertCscEnvironment,
  parseCscStore,
  getCscForEnvironment,
  setCscForEnvironment,
  clearCscForEnvironment,
  cscStoreIsEmpty,
}
