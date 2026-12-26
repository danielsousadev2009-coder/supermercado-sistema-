// Gate do build desktop: sem o build web (com a env pública do Supabase
// embutida pelo Vite) o instalador sairia com tela em branco ou sem
// conexão. Falha cedo, antes do electron-builder, com mensagem clara.
// Nunca imprime valores de env (só confere presença/formato no bundle).
const fs = require('node:fs')
const path = require('node:path')

function checkWebBuild(webDistDir) {
  const problems = []
  const indexPath = path.join(webDistDir, 'index.html')
  if (!fs.existsSync(indexPath)) {
    return [`Build web não encontrado em ${indexPath}. Rode "npm run build" na raiz antes de gerar o instalador.`]
  }
  const index = fs.readFileSync(indexPath, 'utf8')
  if (!/<div id="root">/.test(index)) problems.push('index.html do build web sem <div id="root">.')
  const assetsDir = path.join(webDistDir, 'assets')
  const assets = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir).filter(name => name.endsWith('.js'))
    : []
  if (!assets.length) problems.push('Build web sem bundle JS em assets/.')
  const bundle = assets
    .map(name => fs.readFileSync(path.join(assetsDir, name), 'utf8'))
    .join('\n')
  // A URL pública do Supabase precisa estar embutida (VITE_SUPABASE_URL no
  // build). Sem ela o app abre mas não conecta em nada.
  if (!/https:\/\/[a-z0-9-]+\.supabase\.co/.test(bundle)) {
    problems.push('Bundle web sem a URL pública do Supabase (VITE_SUPABASE_URL ausente no build).')
  }
  if (/service_role/.test(bundle)) {
    problems.push('Bundle web contém referência a service_role; nunca embutir chave secreta no app.')
  }
  return problems
}

if (require.main === module) {
  const webDistDir = process.argv[2] ||
    path.resolve(__dirname, '..', '..', 'web', 'dist')
  const problems = checkWebBuild(webDistDir)
  if (problems.length) {
    console.error('Build desktop bloqueado:')
    for (const problem of problems) console.error(`- ${problem}`)
    process.exit(1)
  }
  console.log('Build web conferido: index.html, bundle e URL pública do Supabase presentes.')
}

module.exports = { checkWebBuild }
