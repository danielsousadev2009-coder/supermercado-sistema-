// Preload da janela principal (Fase 0/C1+M14).
// O token do bridge NUNCA entra no JavaScript da página: ele vive só nesta
// closure, obtido do processo principal por IPC com validação do remetente.
// A página recebe apenas supermarketBridge.fetch(path, init), restrito à
// allowlist de rotas que a web usa, sempre caminho relativo e sem headers
// do chamador — não vira SSRF com token injetado.
// Preload roda em sandbox: só usa contextBridge/ipcRenderer/fetch.
const { contextBridge, ipcRenderer } = require('electron')

const ALLOWED_PAGE_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://supermercado-sistema.vercel.app',
])

function pageIsAllowed() {
  try {
    if (window.location.protocol === 'file:') return true
    return ALLOWED_PAGE_ORIGINS.has(window.location.origin)
  } catch {
    return false
  }
}

let sessionPromise = null

function getSession() {
  if (!sessionPromise) {
    sessionPromise = ipcRenderer.invoke('bridge:get-session').then(session => {
      if (!session || typeof session.token !== 'string' || !session.port) {
        sessionPromise = null
        throw new Error('Bridge local não autorizado para esta janela.')
      }
      return {
        token: session.token,
        port: session.port,
        routes: new Set((session.routes || []).map(([method, path]) => `${method} ${path}`)),
      }
    }).catch(error => {
      sessionPromise = null
      throw error
    })
  }
  return sessionPromise
}

function isAllowedRoute(routes, method, path) {
  if (typeof path !== 'string') return false
  if (!path.startsWith('/') || path.startsWith('//')) return false
  if (/[?#\\\s]/.test(path)) return false
  if (path.split('/').includes('..')) return false
  return routes.has(`${method} ${path}`)
}

// Retry automatico SOMENTE para requisicoes idempotentes (leitura/consulta).
// POST de emissao/autorizacao, configuracao, impressao, manifestacao etc.
// NUNCA e repetido: se a resposta se perdeu, a operacao pode ja ter
// acontecido (ex.: NFC-e transmitida a SEFAZ) e repetir duplicaria a nota.
const IDEMPOTENT_POST_PATHS = new Set([
  '/fiscal/nfce/status',
  '/fiscal/nfce/consult',
  '/fiscal/nfe/consult',
  '/fiscal/nfce/csc/status',
])

function isIdempotentBridgeRequest(method, path) {
  return method === 'GET' || method === 'HEAD' || IDEMPOTENT_POST_PATHS.has(path)
}

async function bridgeFetch(path, init = {}) {
  const method = String(init.method || 'GET').toUpperCase()
  const attempt = async () => {
    const session = await getSession()
    if (!isAllowedRoute(session.routes, method, path)) {
      throw new Error(`Rota do bridge não permitida: ${method} ${path}`)
    }
    const controller = new AbortController()
    const timeoutMs = Number(init.timeoutMs) > 0 ? Number(init.timeoutMs) : 180000
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(`http://127.0.0.1:${session.port}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Supermarket-Bridge-Token': session.token,
        },
        body: method === 'GET' || method === 'HEAD' ? undefined : init.body,
        cache: 'no-store',
        signal: controller.signal,
      })
      return { status: response.status, body: await response.text() }
    } finally {
      clearTimeout(timeout)
    }
  }
  try {
    return await attempt()
  } catch (error) {
    // Porta pode ter mudado (fallback/reinício do bridge): renova a sessão
    // uma vez e tenta de novo — mas só em requisição idempotente. Emissão
    // fiscal e qualquer POST com efeito colateral não são repetidos: o erro
    // sobe para a tela registrar o estado como incerto e consultar, nunca
    // retransmitir às cegas.
    if (error instanceof Error && error.message.startsWith('Rota do bridge não permitida')) throw error
    if (!isIdempotentBridgeRequest(method, path)) {
      sessionPromise = null
      const detail = error instanceof Error ? error.message : 'falha de comunicação'
      throw new Error(
        `A requisição ${method} ${path} falhou (${detail}) e NÃO foi repetida ` +
        'automaticamente, porque ela pode já ter sido executada. Confira o ' +
        'estado antes de tentar de novo.',
        { cause: error },
      )
    }
    sessionPromise = null
    return attempt()
  }
}

if (pageIsAllowed()) {
  contextBridge.exposeInMainWorld('supermarketBridge', {
    fetch: bridgeFetch,
  })
}
