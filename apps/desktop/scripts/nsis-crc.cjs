'use strict'
// Integridade NSIS (CRCCheck): o runtime verifica um CRC32 (zlib) gravado nos
// ultimos 4 bytes, calculado sobre o arquivo a partir do offset 512 (o
// primeiro bloco de 512 bytes do stub fica fora). O comprimento no
// firstheader (length_of_all_following_data) inclui esses 4 bytes do CRC.
//
// O extrator nativo do electron-builder (UninstallerReader, usado no lugar do
// Wine) monta o desinstalador colando stub + bloco interno SEM anexar o CRC:
// o arquivo resultante falha no Windows com
// "NSIS Error: Installer integrity check has failed". Foi o que aconteceu com
// os instaladores ate a 1.0.9 gerados no Linux. As funcoes abaixo corrigem e
// verificam esse CRC; prepare-nsis-build.cjs aplica a mesma correcao dentro
// do electron-builder durante o build.
const zlib = require('node:zlib')

const NSIS_SIGNATURE = Buffer.from([
  0xef, 0xbe, 0xad, 0xde, 0x4e, 0x75, 0x6c, 0x6c,
  0x73, 0x6f, 0x66, 0x74, 0x49, 0x6e, 0x73, 0x74,
]) // 0xDEADBEEF + "NullsoftInst"

// Offset do firstheader (flags + assinatura + length_of_header +
// length_of_all_following_data), ou -1 se nao for um executavel NSIS.
function findFirstHeader(buffer) {
  let index = buffer.indexOf(NSIS_SIGNATURE)
  while (index >= 4) {
    const offset = index - 4
    const flags = buffer.readUInt32LE(offset)
    // FH_FLAGS_MASK: apenas bits baixos conhecidos (uninstall/silent/no-crc...)
    if ((flags & ~0x1f) === 0) return offset
    index = buffer.indexOf(NSIS_SIGNATURE, index + 1)
  }
  return -1
}

function nsisCrc(buffer) {
  return zlib.crc32(buffer.subarray(512)) >>> 0
}

// Verifica estrutura + CRC de um instalador/desinstalador NSIS.
function verifyNsisBuffer(buffer) {
  const firstHeader = findFirstHeader(buffer)
  if (firstHeader < 0) return { ok: false, reason: 'assinatura NSIS nao encontrada' }
  const allLength = buffer.readUInt32LE(firstHeader + 24)
  const expectedEnd = firstHeader + allLength
  if (allLength < 32 || expectedEnd > buffer.length) {
    return { ok: false, reason: `length_of_all_following_data invalido (${allLength})` }
  }
  const stored = buffer.readUInt32LE(expectedEnd - 4)
  const computed = nsisCrc(buffer.subarray(0, expectedEnd - 4))
  if (stored !== computed) {
    return {
      ok: false,
      reason: `CRC divergente: gravado 0x${stored.toString(16)}, calculado 0x${computed.toString(16)}`,
    }
  }
  return { ok: true, firstHeader, allLength }
}

// Corrige um desinstalador montado pelo UninstallerReader (sem CRC):
// aumenta length_of_all_following_data em 4 e anexa o CRC. Se o buffer ja
// estiver integro, devolve sem alteracao.
function fixUninstallerBuffer(buffer) {
  const check = verifyNsisBuffer(buffer)
  if (check.ok) return { buffer, changed: false }
  const firstHeader = findFirstHeader(buffer)
  if (firstHeader < 0) throw new Error('assinatura NSIS nao encontrada no desinstalador')
  const allLength = buffer.readUInt32LE(firstHeader + 24)
  if (firstHeader + allLength !== buffer.length) {
    throw new Error(
      `desinstalador com tamanho inesperado: firstheader em ${firstHeader}, ` +
      `length_of_all_following_data ${allLength}, arquivo com ${buffer.length} bytes`,
    )
  }
  const fixed = Buffer.alloc(buffer.length + 4)
  buffer.copy(fixed)
  fixed.writeUInt32LE(allLength + 4, firstHeader + 24)
  fixed.writeUInt32LE(nsisCrc(fixed.subarray(0, buffer.length)), buffer.length)
  const recheck = verifyNsisBuffer(fixed)
  if (!recheck.ok) throw new Error(`correcao de CRC nao validou: ${recheck.reason}`)
  return { buffer: fixed, changed: true }
}

module.exports = { findFirstHeader, nsisCrc, verifyNsisBuffer, fixUninstallerBuffer }
