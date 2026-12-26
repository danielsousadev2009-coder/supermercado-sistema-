'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const HISTORY_FILENAME = 'validation-diagnostics.json'
const MAX_REPORTS = 20
const MAX_CHECKS = 40
const allowedGroups = new Set([
  'technical',
  'homologation',
  'accreditation',
  'tax',
  'production',
])
const allowedStatuses = new Set([
  'passed',
  'failed',
  'warning',
  'not_run',
  'blocked', 'info',
])

function safeText(value, maxLength) {
  if (typeof value !== 'string') return ''
  return value
    .replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/gi, '[redacted]')
    .replace(/\b(?:password|senha|token|api[_-]?key|private[_ -]?key)\s*[:=]\s*[^,\s]+/gi, '[redacted]')
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[redacted]')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[redacted]')
    .replace(/\b\d{14}\b/g, '[redacted]')
    .slice(0, maxLength)
}

function sanitizeCheck(check) {
  if (!check || typeof check !== 'object' || Array.isArray(check) ||
      typeof check.id !== 'string' || !/^[a-z0-9_-]{1,60}$/i.test(check.id) ||
      !allowedGroups.has(check.group) || !allowedStatuses.has(check.status) ||
      typeof check.label !== 'string' || typeof check.message !== 'string') {
    throw new Error('O relatório contém uma verificação inválida.')
  }
  const sanitized = {
    id: check.id,
    group: check.group,
    label: safeText(check.label, 100),
    status: check.status,
    message: safeText(check.message, 400),
  }
  if (typeof check.value === 'string') {
    sanitized.value = safeText(check.value, 100)
  }
  return sanitized
}

function sanitizeReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report) ||
      typeof report.id !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(report.id) ||
      !Array.isArray(report.checks) || report.checks.length > MAX_CHECKS) {
    throw new Error('O relatório de diagnóstico está incompleto ou inválido.')
  }
  const startedAt = new Date(report.startedAt)
  const completedAt = new Date(report.completedAt)
  if (!Number.isFinite(startedAt.getTime()) || !Number.isFinite(completedAt.getTime())) {
    throw new Error('O relatório de diagnóstico não contém datas válidas.')
  }

  return {
    id: report.id,
    startedAt: startedAt.toISOString(),
    completedAt: completedAt.toISOString(),
    platform: safeText(report.platform, 24),
    platformVersion: safeText(report.platformVersion, 80),
    electronVersion: safeText(report.electronVersion, 24),
    environment: report.environment === 'producao' ? 'producao' : 'homologacao',
    productionEnabled: report.environment === 'producao',
    nfeTransmitted: false,
    numberReserved: false,
    checks: report.checks.map(sanitizeCheck),
  }
}

function historyPath(userDataPath) {
  if (typeof userDataPath !== 'string' || !path.isAbsolute(userDataPath)) {
    throw new Error('O diretório local de dados do aplicativo é inválido.')
  }
  return path.join(userDataPath, HISTORY_FILENAME)
}

async function readDiagnosticHistory(userDataPath) {
  const filePath = historyPath(userDataPath)
  let contents
  try {
    contents = await fs.readFile(filePath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw new Error('Não foi possível ler o histórico local de diagnósticos.')
  }

  let reports
  try {
    reports = JSON.parse(contents)
  } catch {
    // Corrompido nao trava o diagnostico para sempre: quarentena do
    // arquivo (renomeia com sufixo) e historico recomeca vazio.
    await quarantineHistoryFile(filePath)
    return []
  }
  if (!Array.isArray(reports) || reports.length > MAX_REPORTS) {
    await quarantineHistoryFile(filePath)
    return []
  }
  try {
    return reports.map(sanitizeReport)
  } catch {
    await quarantineHistoryFile(filePath)
    return []
  }
}

async function quarantineHistoryFile(filePath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  try {
    await fs.rename(filePath, `${filePath}.corrompido-${stamp}`)
  } catch { /* se nao der para renomear, o proximo save sobrescreve */ }
}

async function saveDiagnosticReport(userDataPath, report) {
  const safeReport = sanitizeReport(report)
  const filePath = historyPath(userDataPath)
  const reports = await readDiagnosticHistory(userDataPath)
  const updated = [
    safeReport,
    ...reports.filter(existing => existing.id !== safeReport.id),
  ].slice(0, MAX_REPORTS)
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(temporaryPath, JSON.stringify(updated), {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    })
    await fs.rename(temporaryPath, filePath)
  } catch (error) {
    await fs.rm(temporaryPath, { force: true }).catch(() => {})
    throw new Error('Não foi possível salvar o histórico local de diagnósticos.')
  }
  return updated
}

module.exports = {
  readDiagnosticHistory,
  saveDiagnosticReport,
  sanitizeReport,
}
