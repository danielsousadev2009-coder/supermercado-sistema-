'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const input = fs.createReadStream(filePath)
    input.on('error', reject)
    input.on('data', chunk => hash.update(chunk))
    input.on('end', () => resolve(hash.digest('hex')))
  })
}

async function writeInstallerChecksum(installerPath) {
  const stat = await fsp.stat(installerPath)
  if (!stat.isFile() || path.extname(installerPath).toLowerCase() !== '.exe') {
    throw new Error('Installer checksum input must be a Windows .exe file.')
  }

  const digest = await hashFile(installerPath)
  const checksumPath = `${installerPath}.sha256`
  const contents = `${digest}  ${path.basename(installerPath)}\n`
  await fsp.writeFile(checksumPath, contents, { encoding: 'utf8' })
  return { digest, checksumPath }
}

async function main() {
  const explicitPath = process.argv[2]
  const packageJson = require('../package.json')
  const installerPath = explicitPath
    ? path.resolve(explicitPath)
    : path.join(__dirname, '..', 'dist', `SuperMarket-${packageJson.version}-Setup.exe`)
  const { digest, checksumPath } = await writeInstallerChecksum(installerPath)
  console.log(`SHA-256: ${digest}`)
  console.log(`Checksum file: ${checksumPath}`)
}

if (require.main === module) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}

module.exports = { writeInstallerChecksum }
