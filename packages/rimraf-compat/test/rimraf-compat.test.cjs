const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const rimraf = require('../index.cjs')

function createTempDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'rimraf-compat-'))
}

test('preserves the legacy callback and maxBusyTries API', async () => {
  const directory = createTempDirectory()

  await new Promise((resolve, reject) => {
    rimraf(directory, { maxBusyTries: 6 }, (error) => {
      if (error) reject(error)
      else resolve()
    })
  })

  assert.equal(fs.existsSync(directory), false)
})

test('preserves the legacy sync API and maxBusyTries option', () => {
  const directory = createTempDirectory()

  rimraf.sync(directory, { maxBusyTries: 6 })

  assert.equal(fs.existsSync(directory), false)
})
