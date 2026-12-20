const rimrafCore = require('rimraf-core').rimraf

function normalizeOptions(options = {}) {
  const normalized = { ...options }
  if (normalized.maxBusyTries !== undefined) {
    normalized.maxRetries ??= normalized.maxBusyTries
    delete normalized.maxBusyTries
  }
  return normalized
}

function rimraf(path, options, callback) {
  if (typeof options === 'function') {
    callback = options
    options = {}
  }

  const result = rimrafCore(path, normalizeOptions(options))
  if (typeof callback === 'function') {
    result.then(() => callback(null), callback)
    return
  }
  return result
}

rimraf.sync = (path, options) => rimrafCore.sync(path, normalizeOptions(options))

module.exports = rimraf
