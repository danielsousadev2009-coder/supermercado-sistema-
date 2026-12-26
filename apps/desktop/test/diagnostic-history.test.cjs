const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const {
  readDiagnosticHistory,
  saveDiagnosticReport,
} = require('../src/diagnostic-history.cjs')

function report(id, overrides = {}) {
  const timestamp = new Date().toISOString()
  return {
    id,
    startedAt: timestamp,
    completedAt: timestamp,
    platform: 'win32',
    platformVersion: 'Windows test',
    electronVersion: '42.0.0',
    checks: [{
      id: 'a1_private_key',
      group: 'technical',
      label: 'Assinatura local',
      status: 'passed',
      message: 'A senha=not-a-secret e os identificadores 11222333000181 e 11.222.333/0001-81 não devem persistir.',
      value: 'RSA-SHA256',
    }],
    ...overrides,
  }
}

async function withTemporaryDirectory(callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'zenira-diagnostic-history-'))
  try {
    await callback(directory)
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
}

test('stores a bounded sanitized diagnostic history locally', async () => {
  await withTemporaryDirectory(async directory => {
    const saved = await saveDiagnosticReport(directory, report('first'))
    assert.equal(saved.length, 1)
    assert.equal(saved[0].environment, 'homologacao')
    assert.equal(saved[0].productionEnabled, false)
    assert.equal(saved[0].nfeTransmitted, false)
    assert.match(saved[0].checks[0].message, /\[redacted\]/)
    assert.doesNotMatch(JSON.stringify(saved), /not-a-secret|11222333000181|11\.222\.333\/0001-81/)
    assert.deepEqual(await readDiagnosticHistory(directory), saved)

    for (let index = 0; index < 22; index += 1) {
      await saveDiagnosticReport(directory, report(`run-${index}`))
    }
    const history = await readDiagnosticHistory(directory)
    assert.equal(history.length, 20)
    assert.equal(history[0].id, 'run-21')
    assert.equal(history.at(-1).id, 'run-2')
  })
})

test('historico corrompido vai para quarentena e recomeca vazio', async () => {
  await withTemporaryDirectory(async directory => {
    await fs.writeFile(path.join(directory, 'validation-diagnostics.json'), '{invalid')
    assert.deepEqual(await readDiagnosticHistory(directory), [])
    const files = await fs.readdir(directory)
    assert.ok(files.some(name => name.includes('.corrompido-')),
      `quarentena preservada: ${files.join(',')}`)
    // E o proximo diagnostico salva normalmente.
    await saveDiagnosticReport(directory, report('depois-da-quarentena'))
    assert.equal((await readDiagnosticHistory(directory)).length, 1)
  })
})
