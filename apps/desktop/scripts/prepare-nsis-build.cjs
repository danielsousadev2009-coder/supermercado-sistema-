'use strict'
// Prepara o electron-builder para gerar o instalador Windows no Linux/macOS
// sem Wine, com desinstalador integro.
//
// Contexto: fora do Windows, o electron-builder precisa executar o instalador
// intermediario (BUILD_UNINSTALLER) para ele escrever o desinstalador. No
// Linux ele usaria o Wine; o caminho alternativo (UninstallerReader, extrator
// nativo) monta o desinstalador sem o CRC final do NSIS, e o arquivo falha no
// Windows com "Installer integrity check has failed" — foi assim ate a 1.0.9,
// com um patch manual em node_modules que forcava o extrator.
//
// Este script aplica, de forma reproduzivel e idempotente, os dois ajustes em
// node_modules/app-builder-lib:
//   1. NsisTarget.js: usar o UninstallerReader fora do Windows (sem Wine);
//   2. nsisUtil.js: corrigir o CRC do desinstalador extraido (ver nsis-crc.cjs).
// Se o padrao esperado nao for encontrado (mudanca de versao do
// electron-builder), o script falha alto em vez de gerar instalador quebrado.
const fs = require('node:fs')
const path = require('node:path')

const MARKER = 'ZENIRA-NSIS-CRC'

function patchNsisTarget(source) {
  if (source.includes(MARKER)) return { source, changed: false }
  const upstream = 'if ((0, macosVersion_1.isMacOsCatalina)()) {'
  const manualPatch = 'if (true) { // workaround local: extrator nativo em vez de Wine'
  const replacement =
    `if (process.platform !== "win32") { // ${MARKER}: extrator nativo + CRC corrigido, sem Wine`
  if (source.includes(upstream)) {
    return { source: source.replace(upstream, replacement), changed: true }
  }
  if (source.includes(manualPatch)) {
    return { source: source.replace(manualPatch, replacement), changed: true }
  }
  throw new Error(
    'NsisTarget.js: padrao do UninstallerReader nao encontrado; ' +
    'revise prepare-nsis-build.cjs para esta versao do electron-builder.',
  )
}

function patchNsisUtil(source) {
  if (source.includes(MARKER)) return { source, changed: false }
  const upstream = [
    '        await fs.writeFile(uninstallerPath, executable);',
    '        await fs.appendFile(uninstallerPath, innerBuffer);',
  ].join('\n')
  const replacement = [
    `        // ${MARKER}: o bloco interno nao traz o CRC final do NSIS; sem`,
    '        // ele o desinstalador falha com "Installer integrity check has',
    '        // failed". Aumenta length_of_all_following_data e anexa o CRC32',
    '        // (zlib) calculado a partir do offset 512, como o runtime espera.',
    '        const uninstallerBuffer = Buffer.concat([executable, innerBuffer]);',
    '        const firstHeaderOffset = executable.length;',
    '        uninstallerBuffer.writeUInt32LE(',
    '            uninstallerBuffer.readUInt32LE(firstHeaderOffset + 24) + 4,',
    '            firstHeaderOffset + 24);',
    '        const crcBuffer = Buffer.alloc(4);',
    '        crcBuffer.writeUInt32LE(zlib.crc32(uninstallerBuffer.subarray(512)) >>> 0, 0);',
    '        await fs.writeFile(uninstallerPath, Buffer.concat([uninstallerBuffer, crcBuffer]));',
  ].join('\n')
  if (!source.includes(upstream)) {
    throw new Error(
      'nsisUtil.js: padrao do UninstallerReader nao encontrado; ' +
      'revise prepare-nsis-build.cjs para esta versao do electron-builder.',
    )
  }
  return { source: source.replace(upstream, replacement), changed: true }
}

function findAppBuilderLib(startDir) {
  let dir = startDir
  for (;;) {
    const candidate = path.join(dir, 'node_modules', 'app-builder-lib')
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function prepareNsisBuild(startDir = __dirname) {
  const lib = findAppBuilderLib(startDir)
  if (!lib) throw new Error('app-builder-lib nao encontrado; rode npm install na raiz do repo.')
  const targets = [
    ['out/targets/nsis/NsisTarget.js', patchNsisTarget],
    ['out/targets/nsis/nsisUtil.js', patchNsisUtil],
  ]
  const results = []
  for (const [relative, patch] of targets) {
    const file = path.join(lib, relative)
    const { source, changed } = patch(fs.readFileSync(file, 'utf8'))
    if (changed) fs.writeFileSync(file, source)
    results.push(`${relative}: ${changed ? 'patch aplicado' : 'ja estava aplicado'}`)
  }
  return results
}

if (require.main === module) {
  try {
    for (const line of prepareNsisBuild()) console.log(`[nsis] ${line}`)
  } catch (error) {
    console.error(`[nsis] FALHA: ${error.message}`)
    process.exit(1)
  }
}

module.exports = { patchNsisTarget, patchNsisUtil, prepareNsisBuild, MARKER }
