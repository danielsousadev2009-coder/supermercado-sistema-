// Allowlist de rotas do bridge que a página (renderer) pode chamar via preload.
// É a superfície mínima que a web realmente usa (todos os call sites passam por
// bridgeFetch em apps/web/src/App.tsx). Rotas do servidor fora desta lista
// (ex.: /scale/*)
// continuam existindo no bridge, mas não são alcançáveis pela página.
const BRIDGE_ROUTES = Object.freeze([
  ['GET', '/health'],
  ['GET', '/printers'],
  ['POST', '/printer/test'],
  ['POST', '/printer/receipt'],
  ['POST', '/printer/danfe-pdf'],
  ['GET', '/diagnostics/history'],
  ['POST', '/diagnostics/run'],
  ['GET', '/fiscal/status'],
  ['GET', '/fiscal/nfe/certificate/status'],
  ['POST', '/fiscal/nfe/certificate/configure'],
  ['POST', '/fiscal/nfe/certificate/clear'],
  ['POST', '/fiscal/nfe/consult'],
  ['POST', '/fiscal/nfe/distribute'],
  ['POST', '/fiscal/nfe/manifest'],
  ['POST', '/fiscal/danfe'],
  ['GET', '/fiscal/nfce/csc/status'],
  ['POST', '/fiscal/nfce/csc/status'],
  ['POST', '/fiscal/nfce/csc/configure'],
  ['POST', '/fiscal/nfce/csc/clear'],
  ['POST', '/fiscal/nfce/status'],
  ['POST', '/fiscal/nfce/authorize'],
  ['POST', '/fiscal/nfce/consult'],
].map(([method, path]) => Object.freeze({ method, path })))

const allowed = new Set(BRIDGE_ROUTES.map(route => `${route.method} ${route.path}`))

function isAllowedBridgeRoute(method, path) {
  if (typeof method !== 'string' || typeof path !== 'string') return false
  // Só caminho relativo simples: sem query, sem fragmento, sem barra dupla,
  // sem segmentos de navegação e sem URL absoluta.
  if (!path.startsWith('/') || path.startsWith('//')) return false
  if (/[?#\\\s]/.test(path)) return false
  if (path.split('/').includes('..')) return false
  return allowed.has(`${method.toUpperCase()} ${path}`)
}

module.exports = { BRIDGE_ROUTES, isAllowedBridgeRoute }
