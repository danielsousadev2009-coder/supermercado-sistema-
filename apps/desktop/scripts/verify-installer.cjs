'use strict'
// Confere a integridade NSIS (estrutura + CRC) de um instalador ou
// desinstalador gerado, sem precisar do Windows:
//   node apps/desktop/scripts/verify-installer.cjs <arquivo.exe> [...]
// Sai com codigo 1 se algum arquivo estiver invalido. Para o instalador
// completo, a conferencia do desinstalador embutido exige extrair com 7-Zip
// (ver docs/INSTALACAO-LOJA.md) e rodar este script no arquivo extraido.
const fs = require('node:fs')
const { verifyNsisBuffer } = require('./nsis-crc.cjs')

function verifyFile(file) {
  const buffer = fs.readFileSync(file)
  const result = verifyNsisBuffer(buffer)
  return { file, size: buffer.length, ...result }
}

if (require.main === module) {
  const files = process.argv.slice(2)
  if (!files.length) {
    console.error('Uso: node verify-installer.cjs <arquivo.exe> [...]')
    process.exit(2)
  }
  let failed = false
  for (const file of files) {
    try {
      const result = verifyFile(file)
      if (result.ok) {
        console.log(`OK    ${file} (${result.size} bytes, CRC NSIS valido)`)
      } else {
        failed = true
        console.log(`FALHA ${file} (${result.size} bytes): ${result.reason}`)
      }
    } catch (error) {
      failed = true
      console.log(`FALHA ${file}: ${error.message}`)
    }
  }
  process.exit(failed ? 1 : 0)
}

module.exports = { verifyFile }
