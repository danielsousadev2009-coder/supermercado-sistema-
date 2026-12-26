'use strict'
// Regressao do desinstalador quebrado (<= 1.0.9): o extrator nativo do
// electron-builder montava o desinstalador sem o CRC final do NSIS e o
// Windows respondia "Installer integrity check has failed".
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const {
  findFirstHeader,
  verifyNsisBuffer,
  fixUninstallerBuffer,
} = require('../scripts/nsis-crc.cjs')
const { patchNsisTarget, patchNsisUtil } = require('../scripts/prepare-nsis-build.cjs')

// Buffer sintetico no formato do desinstalador extraido: stub de 57856 bytes
// + firstheader + dados, SEM o CRC final (como o UninstallerReader gerava).
function brokenUninstaller() {
  const stub = Buffer.alloc(57856, 0x4d)
  const payload = Buffer.alloc(2048, 0x61)
  const firstHeader = Buffer.alloc(28)
  firstHeader.writeUInt32LE(1, 0) // FH_FLAGS_UNINSTALL
  Buffer.from([0xef, 0xbe, 0xad, 0xde]).copy(firstHeader, 4)
  firstHeader.write('NullsoftInst', 8, 'latin1')
  firstHeader.writeUInt32LE(195428, 20) // length_of_header (descomprimido)
  firstHeader.writeUInt32LE(28 + payload.length, 24) // length_of_all_following_data
  return Buffer.concat([stub, firstHeader, payload])
}

test('desinstalador sem CRC final e detectado como invalido', () => {
  const broken = brokenUninstaller()
  assert.equal(findFirstHeader(broken), 57856)
  assert.equal(verifyNsisBuffer(broken).ok, false)
})

test('fixUninstallerBuffer anexa o CRC que o runtime do NSIS espera', () => {
  const broken = brokenUninstaller()
  const { buffer: fixed, changed } = fixUninstallerBuffer(broken)
  assert.equal(changed, true)
  assert.equal(fixed.length, broken.length + 4)
  // length_of_all_following_data cresce 4 para incluir o CRC
  assert.equal(fixed.readUInt32LE(57856 + 24), broken.readUInt32LE(57856 + 24) + 4)
  // CRC32 zlib sobre o arquivo a partir do offset 512, gravado no fim
  const expected = zlib.crc32(fixed.subarray(512, fixed.length - 4)) >>> 0
  assert.equal(fixed.readUInt32LE(fixed.length - 4), expected)
  assert.equal(verifyNsisBuffer(fixed).ok, true)
  // idempotente: corrigir de novo nao muda nada
  const again = fixUninstallerBuffer(fixed)
  assert.equal(again.changed, false)
  assert.equal(again.buffer.length, fixed.length)
})

test('arquivo que nao e NSIS e rejeitado', () => {
  assert.equal(verifyNsisBuffer(Buffer.alloc(4096, 1)).ok, false)
  assert.throws(() => fixUninstallerBuffer(Buffer.alloc(4096, 1)), /assinatura NSIS/)
})

test('patch do NsisTarget troca Wine/macOS pelo extrator fora do Windows', () => {
  const upstream = '        if ((0, macosVersion_1.isMacOsCatalina)()) {'
  const { source, changed } = patchNsisTarget(upstream)
  assert.equal(changed, true)
  assert.match(source, /process\.platform !== "win32"/)
  assert.equal(patchNsisTarget(source).changed, false)
  // tambem reconhece o patch manual antigo
  const manual = '        if (true) { // workaround local: extrator nativo em vez de Wine'
  assert.equal(patchNsisTarget(manual).changed, true)
  assert.throws(() => patchNsisTarget('codigo diferente'), /padrao/)
})

test('patch do nsisUtil corrige o CRC do desinstalador extraido', () => {
  const upstream = [
    '        await fs.writeFile(uninstallerPath, executable);',
    '        await fs.appendFile(uninstallerPath, innerBuffer);',
  ].join('\n')
  const { source, changed } = patchNsisUtil(upstream)
  assert.equal(changed, true)
  assert.match(source, /zlib\.crc32\(uninstallerBuffer\.subarray\(512\)\)/)
  assert.match(source, /firstHeaderOffset \+ 24\) \+ 4/)
  assert.equal(patchNsisUtil(source).changed, false)
  assert.throws(() => patchNsisUtil('codigo diferente'), /padrao/)
})

test('installer.nsh tolera desinstalador antigo quebrado na atualizacao', () => {
  const include = fs.readFileSync(
    path.resolve(__dirname, '../resources/installer.nsh'), 'utf8')
  // remove o desinstalador quebrado das versoes <= 1.0.9 antes de instalar
  assert.match(include, /!macro customInit/)
  assert.match(include, /VersionCompare\} \$R0 "1\.0\.10"/)
  assert.match(include, /Delete "\$R1\\\$\{UNINSTALL_FILENAME\}"/)
  // e nao aborta a atualizacao se o desinstalador antigo falhar
  assert.match(include, /!macro customUnInstallCheck\n/)
  assert.match(include, /!macro customUnInstallCheckCurrentUser/)
})
