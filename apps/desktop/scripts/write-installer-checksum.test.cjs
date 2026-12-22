'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { writeInstallerChecksum } = require('./write-installer-checksum.cjs')

test('writes a SHA-256 sidecar calculated from the installer bytes', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'zenira-installer-hash-'))
  const installerPath = path.join(directory, 'SuperMarket-test-Setup.exe')
  const contents = Buffer.from('local installer test fixture')

  try {
    await fs.writeFile(installerPath, contents)
    const result = await writeInstallerChecksum(installerPath)
    const expectedDigest = crypto.createHash('sha256').update(contents).digest('hex')

    assert.equal(result.digest, expectedDigest)
    assert.equal(
      await fs.readFile(result.checksumPath, 'utf8'),
      `${expectedDigest}  SuperMarket-test-Setup.exe\n`,
    )
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})
