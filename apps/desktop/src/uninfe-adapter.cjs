'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { DefaultXmlBuilder } = require('@brasil-fiscal/nfe')
const fiscal = require('./fiscal.cjs')

const MAX_FILE_BYTES = 5 * 1024 * 1024
const AUTHORIZED_STATUSES = new Set(['100', '150'])

function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function xmlValue(xml, name) {
  return new RegExp(`<${name}\\b[^>]*>([^<]*)</${name}>`).exec(String(xml || ''))?.[1]?.trim() || null
}

function xmlElement(xml, name) {
  return new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?</${name}>`).exec(String(xml || ''))?.[0] || null
}

function accessKeyCheckDigit(accessKey) {
  const body = String(accessKey).slice(0, 43)
  let weight = 2
  let sum = 0
  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += Number(body[index]) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  const remainder = sum % 11
  return String(remainder < 2 ? 0 : 11 - remainder)
}

function validAccessKey(accessKey, model) {
  if (!/^\d{44}$/.test(String(accessKey || ''))) return false
  if (String(accessKey).slice(20, 22) !== String(model)) return false
  return String(accessKey).slice(-1) === accessKeyCheckDigit(accessKey)
}

function safeName(value) {
  return String(value || '').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 180)
}

async function ensureDirectories(root) {
  const folders = {
    root,
    general: path.join(root, 'Geral'),
    generalReturn: path.join(root, 'Geral', 'Retorno'),
    envio: path.join(root, 'Envio'),
    retorno: path.join(root, 'Retorno'),
    enviados: path.join(root, 'Enviados'),
    erros: path.join(root, 'Erros'),
    backup: path.join(root, 'Backup'),
    validar: path.join(root, 'Validar'),
    validado: path.join(root, 'Validar', 'Validado'),
    processando: path.join(root, 'Enviados', 'EmProcessamento'),
    autorizados: path.join(root, 'Enviados', 'Autorizados'),
  }
  await Promise.all(Object.values(folders).map(folder =>
    fs.promises.mkdir(folder, { recursive: true, mode: 0o700 }),
  ))
  return folders
}

function normalizeConfig(config = {}) {
  const environment = config.environment === 'producao' ? 'producao' : 'homologacao'
  return {
    environment,
    cnpj: String(config.cnpj || '').replace(/\D/g, ''),
    uf: String(config.uf || 'MA').toUpperCase(),
    cuf: '21',
    cscId: String(config.cscId || '').trim(),
    csc: String(config.csc || '').trim(),
    certificatePath: String(config.certificatePath || ''),
    certificatePassword: String(config.certificatePassword || ''),
  }
}

async function writeAtomic(folder, fileName, contents) {
  await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 })
  const target = path.join(folder, safeName(fileName))
  const temporary = `${target}.${crypto.randomUUID()}.tmp`
  await fs.promises.writeFile(temporary, Buffer.isBuffer(contents) ? contents : String(contents), {
    encoding: Buffer.isBuffer(contents) ? undefined : 'utf8',
    mode: 0o600,
    flag: 'wx',
  })
  try {
    await fs.promises.copyFile(temporary, target, fs.constants.COPYFILE_EXCL)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const existing = await fs.promises.readFile(target)
    const incoming = Buffer.isBuffer(contents) ? contents : Buffer.from(String(contents), 'utf8')
    if (!existing.equals(incoming)) {
      throw new Error(`Já existe um arquivo fiscal diferente: ${target}`)
    }
  } finally {
    await fs.promises.rm(temporary, { force: true })
  }
  return target
}

function buildAutoConfiguration(config, folders) {
  const cfg = normalizeConfig(config)
  if (!/^\d{14}$/.test(cfg.cnpj)) throw new Error('CNPJ da empresa inválido para configurar o UniNFe.')
  if (!/^21$/.test(cfg.cuf)) throw new Error('UniNFe neste módulo está configurado somente para Maranhão (MA).')
  if (cfg.environment === 'producao' && (!/^\d+$/.test(cfg.cscId) || cfg.csc.length < 8)) {
    throw new Error('CSC e ID Token são obrigatórios para configurar NFC-e em produção.')
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<altConfUniNFe>
  <DadosEmpresa CNPJ="${escapeXml(cfg.cnpj)}" Servico="0">
    <Nome>Zenira Supermercado</Nome>
  </DadosEmpresa>
  <PastaXmlEnvio>${escapeXml(folders.envio)}</PastaXmlEnvio>
  <PastaXmlRetorno>${escapeXml(folders.retorno)}</PastaXmlRetorno>
  <PastaXmlEnviado>${escapeXml(folders.enviados)}</PastaXmlEnviado>
  <PastaXmlErro>${escapeXml(folders.erros)}</PastaXmlErro>
  <PastaBackup>${escapeXml(folders.backup)}</PastaBackup>
  <PastaValidar>${escapeXml(folders.validar)}</PastaValidar>
  <UnidadeFederativaCodigo>${cfg.cuf}</UnidadeFederativaCodigo>
  <AmbienteCodigo>${cfg.environment === 'producao' ? '1' : '2'}</AmbienteCodigo>
  <tpEmis>1</tpEmis>
  <UsaCertificado>true</UsaCertificado>
  <CertificadoInstalado>false</CertificadoInstalado>
  <CertificadoArquivo>${escapeXml(cfg.certificatePath)}</CertificadoArquivo>
  <CertificadoSenha>${escapeXml(cfg.certificatePassword)}</CertificadoSenha>
  <IndSinc>1</IndSinc>
  <IndSincNFCe>1</IndSincNFCe>
  <IdentificadorCSC>${escapeXml(cfg.cscId)}</IdentificadorCSC>
  <TokenCSC>${escapeXml(cfg.csc)}</TokenCSC>
  <CriaPastasAutomaticamente>true</CriaPastasAutomaticamente>
</altConfUniNFe>`
}

async function writeQueueState(statePath, operation) {
  await fs.promises.mkdir(path.dirname(statePath), { recursive: true, mode: 0o700 })
  const temporary = `${statePath}.${crypto.randomUUID()}.tmp`
  await fs.promises.writeFile(temporary, JSON.stringify(operation, null, 2), {
    mode: 0o600,
    flag: 'wx',
  })
  await fs.promises.rename(temporary, statePath)
}

function parseProcessedXml(xml) {
  const accessKey = xmlValue(xml, 'chNFe')
  const protocol = xmlValue(xml, 'nProt')
  const status = xmlValue(xml, 'cStat')
  const signedNfe = String(xml).match(/<NFe\b[\s\S]*?<\/NFe>/)?.[0] || null
  return {
    accessKey,
    protocol,
    status,
    signedXml: signedNfe,
    authorizedXml: String(xml),
  }
}

async function readMatchingReturn(folders, accessKey, suffixes) {
  for (const suffix of suffixes) {
    const candidates = [
      path.join(folders.retorno, `${accessKey}${suffix}`),
      path.join(folders.enviados, `${accessKey}${suffix}`),
      path.join(folders.autorizados, `${accessKey}${suffix}`),
    ]
    for (const candidate of candidates) {
      try {
        const stat = await fs.promises.stat(candidate)
        if (stat.isFile() && stat.size <= MAX_FILE_BYTES) {
          return { path: candidate, xml: await fs.promises.readFile(candidate, 'utf8') }
        }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
  }
  return null
}

async function readSignedNfeReturn(folders, accessKey) {
  for (const folder of [folders.retorno, folders.enviados, folders.autorizados]) {
    const candidate = path.join(folder, `${accessKey}-nfe.xml`)
    try {
      const stat = await fs.promises.stat(candidate)
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue
      const xml = await fs.promises.readFile(candidate, 'utf8')
      const signedXml = xml.match(/<NFe\b[\s\S]*?<\/NFe>/)?.[0]
      if (signedXml && /<Signature\b/.test(signedXml)) return { path: candidate, xml, signedXml }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return null
}

async function archiveSituationReturns(folders, accessKey, queueRoot) {
  const historyRoot = path.join(queueRoot, 'situation-history')
  for (const suffix of ['-sit.xml', '-sit.err']) {
    const result = await readMatchingReturn(folders, accessKey, [suffix])
    if (!result) continue
    await fs.promises.mkdir(historyRoot, { recursive: true, mode: 0o700 })
    const archivedPath = path.join(historyRoot, `${Date.now()}-${path.basename(result.path)}`)
    await fs.promises.rename(result.path, archivedPath)
  }
}

async function rebuildAuthorizedReturn(folders, operation, situation) {
  const protocolXml = xmlElement(situation.xml, 'protNFe')
  const protocolInfo = xmlElement(protocolXml || '', 'infProt')
  const status = xmlValue(protocolInfo || '', 'cStat')
  if (!AUTHORIZED_STATUSES.has(String(status))) return false

  const signedReturn = await readSignedNfeReturn(folders, operation.accessKey)
  const signedXml = signedReturn?.signedXml
  if (!signedXml) return false

  const signedKey = signedXml.match(/<infNFe\b[^>]*Id="NFe(\d{44})"/)?.[1]
  const protocolKey = xmlValue(protocolInfo || '', 'chNFe')
  const protocol = xmlValue(protocolInfo || '', 'nProt')
  if (signedKey !== operation.accessKey ||
      xmlValue(signedXml, 'mod') !== operation.model ||
      Number(xmlValue(signedXml, 'serie')) !== operation.series ||
      Number(xmlValue(signedXml, 'nNF')) !== operation.number ||
      xmlValue(xmlElement(signedXml, 'emit') || '', 'CNPJ')?.replace(/\D/g, '') !== operation.cnpj ||
      protocolKey !== operation.accessKey ||
      !/^\d{15}$/.test(String(protocol || ''))) {
    throw new Error('O XML assinado ou protocolo da consulta diverge da reserva NFC-e.')
  }

  const processedXml = `<?xml version="1.0" encoding="utf-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${signedXml}${protocolXml}</nfeProc>`
  await writeAtomic(folders.retorno, `${operation.accessKey}-procNFe.xml`, processedXml)
  return true
}

function operationFromAccessKey(documentId, accessKey, model, environment = 'homologacao') {
  if (!validAccessKey(accessKey, model)) {
    throw new Error('Chave de acesso inválida para consulta de situação.')
  }
  return {
    version: 1,
    documentId,
    model: String(model),
    environment,
    cnpj: accessKey.slice(6, 20),
    series: Number(accessKey.slice(22, 25)),
    number: Number(accessKey.slice(25, 34)),
    accessKey,
    status: 'unknown',
    attempts: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

function createAdapter({ userDataPath }) {
  const root = path.join(userDataPath, 'fiscal', 'uninfe')
  let foldersPromise = ensureDirectories(root)

  async function prepare(config) {
    const cfg = normalizeConfig(config)
    const folders = await foldersPromise
    if (cfg.certificatePath && cfg.certificatePassword) {
      const target = path.join(root, 'certificado-a1.pfx')
      await fs.promises.copyFile(cfg.certificatePath, target, fs.constants.COPYFILE_EXCL).catch(async error => {
        if (error.code !== 'EEXIST') throw error
        const existing = await fs.promises.readFile(target)
        const incoming = await fs.promises.readFile(cfg.certificatePath)
        if (!existing.equals(incoming)) throw new Error('O certificado UniNFe local diverge do certificado configurado.')
      })
      await fs.promises.chmod(target, 0o600)
      cfg.certificatePath = target
    }
    const configXml = buildAutoConfiguration(cfg, folders)
    await writeAtomic(folders.general, 'uninfe-alt-con.xml', configXml)
    return { root, folders, configured: true }
  }

  async function prepareXml({ documentId, model, xml, environment, series, number, cnpj }) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(documentId || ''))) {
      throw new Error('Documento fiscal reservado inválido.')
    }
    if (!['55', '65'].includes(String(model))) throw new Error('Modelo fiscal UniNFe não suportado.')
    if (typeof xml !== 'string' || !xml.trim()) throw new Error('XML fiscal ausente.')

    const match = xml.match(/<infNFe\b[^>]*Id="NFe(\d{44})"/)
    if (!match) throw new Error('O UniNFe não recebeu uma chave de acesso válida no XML.')
    const accessKey = match[1]
    if (!validAccessKey(accessKey, model)) throw new Error('O XML gerado possui uma chave de acesso inválida.')
    if (xmlValue(xml, 'mod') !== String(model)) throw new Error('O XML não corresponde ao modelo fiscal reservado.')
    if (xmlValue(xml, 'serie') !== String(series) || xmlValue(xml, 'nNF') !== String(number)) {
      throw new Error('A série ou o número do XML não correspondem à reserva fiscal.')
    }
    if (!/^\d{14}$/.test(String(cnpj || '').replace(/\D/g, ''))) {
      throw new Error('CNPJ do emitente inválido.')
    }

    const folders = await foldersPromise
    const queueRoot = path.join(root, 'queue', documentId)
    await fs.promises.mkdir(queueRoot, { recursive: true, mode: 0o700 })
    const statePath = path.join(queueRoot, 'operation.json')
    let existing
    try {
      existing = JSON.parse(await fs.promises.readFile(statePath, 'utf8'))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (existing) {
      if (existing.model !== String(model) || existing.environment !== environment ||
          Number(existing.series) !== Number(series) || Number(existing.number) !== Number(number) ||
          existing.cnpj !== String(cnpj).replace(/\D/g, '')) {
        throw new Error('A reserva local NFC-e diverge da venda atual.')
      }
      if (!validAccessKey(existing.accessKey, model) ||
          existing.accessKey.slice(6, 20) !== existing.cnpj ||
          Number(existing.accessKey.slice(22, 25)) !== existing.series ||
          Number(existing.accessKey.slice(25, 34)) !== existing.number) {
        throw new Error('A chave fiscal local diverge da reserva NFC-e.')
      }
      let existingXml
      try {
        existingXml = await fs.promises.readFile(
          path.join(queueRoot, `${existing.accessKey}-nfe.xml`),
          'utf8',
        )
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        throw new Error('O XML local da reserva NFC-e está ausente. Não gere outra chave nem retransmita.')
      }
      const existingXmlKey = existingXml.match(/<infNFe\b[^>]*Id="NFe(\d{44})"/)?.[1]
      if (existingXmlKey !== existing.accessKey ||
          xmlValue(existingXml, 'mod') !== existing.model ||
          Number(xmlValue(existingXml, 'serie')) !== existing.series ||
          Number(xmlValue(existingXml, 'nNF')) !== existing.number ||
          xmlValue(xmlElement(existingXml, 'emit') || '', 'CNPJ')?.replace(/\D/g, '') !== existing.cnpj) {
        throw new Error('O XML local não corresponde à chave e aos dados da reserva NFC-e.')
      }
      return { ...existing, unsignedXml: existingXml }
    }

    const operation = {
      version: 1,
      documentId,
      model: String(model),
      environment,
      series: Number(series),
      number: Number(number),
      cnpj: String(cnpj).replace(/\D/g, ''),
      accessKey,
      status: 'prepared',
      attempts: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    await writeAtomic(queueRoot, `${accessKey}-nfe.xml`, xml)
    await writeQueueState(statePath, operation)

    return { ...operation, unsignedXml: xml, xmlPath: path.join(queueRoot, `${accessKey}-nfe.xml`) }
  }

  async function sendPrepared(documentId) {
    const queueRoot = path.join(root, 'queue', documentId)
    const statePath = path.join(queueRoot, 'operation.json')
    let operation
    try {
      operation = JSON.parse(await fs.promises.readFile(statePath, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('Não existe NFC-e preparada para transmitir.')
      throw error
    }
    if (operation.status !== 'prepared') {
      throw new Error('A NFC-e já iniciou o envio ou está em recuperação. Consulte a situação; não retransmita.')
    }
    const xmlPath = path.join(queueRoot, `${operation.accessKey}-nfe.xml`)
    const xml = await fs.promises.readFile(xmlPath, 'utf8')
    const folders = await foldersPromise
    operation.status = 'sending'
    operation.updatedAt = new Date().toISOString()
    await writeQueueState(statePath, operation)
    const xmlPathInQueue = await writeAtomic(folders.envio, `${operation.accessKey}-nfe.xml`, xml)
    operation.status = 'queued'
    operation.sentAt = operation.sentAt || new Date().toISOString()
    operation.updatedAt = operation.sentAt
    await writeQueueState(statePath, operation)
    return { ...operation, unsignedXml: xml, xmlPath: xmlPathInQueue }
  }

  async function submitXml({ documentId, model, nfe, environment, series, number, cnpj }) {
    if (!nfe || typeof nfe !== 'object') throw new Error('Dados fiscais ausentes.')
    const xml = new DefaultXmlBuilder().build(nfe)
    await prepareXml({ documentId, model, xml, environment, series, number, cnpj })
    return sendPrepared(documentId)
  }

  async function reconcile(documentId) {
    const queueRoot = path.join(root, 'queue', documentId)
    const statePath = path.join(queueRoot, 'operation.json')
    let operation
    try {
      operation = JSON.parse(await fs.promises.readFile(statePath, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
    const folders = await foldersPromise
    const accessKey = operation.accessKey

    const processed = await readMatchingReturn(folders, accessKey, [
      '-procNFe.xml',
      '-procNFe-nfe.xml',
    ])
    if (processed) {
      const parsed = parseProcessedXml(processed.xml)
      if (!/<nfeProc\b/.test(processed.xml)) {
        operation.status = 'unknown'
        operation.message = 'O retorno localizado não é um XML nfeProc processado pela SEFAZ.'
        operation.updatedAt = new Date().toISOString()
        await writeQueueState(statePath, operation)
        return { ...operation, success: false }
      }
      if (!AUTHORIZED_STATUSES.has(String(parsed.status)) &&
          !/cStat="?(100|150)/.test(processed.xml)) {
        operation.status = 'unknown'
        operation.message = 'O XML processado não contém status de autorização conclusivo.'
        operation.updatedAt = new Date().toISOString()
        await writeQueueState(statePath, operation)
        return { ...operation, success: false }
      }
      if (!validAccessKey(parsed.accessKey || accessKey, operation.model)) {
        throw new Error('O XML processado pelo UniNFe possui chave inválida.')
      }
      if (parsed.accessKey !== accessKey ||
          xmlValue(processed.xml, 'mod') !== operation.model ||
          Number(xmlValue(processed.xml, 'serie')) !== operation.series ||
          Number(xmlValue(processed.xml, 'nNF')) !== operation.number ||
          xmlValue(xmlElement(processed.xml, 'emit') || '', 'CNPJ')?.replace(/\D/g, '') !== operation.cnpj) {
        throw new Error('O XML processado pelo UniNFe diverge da reserva fiscal, chave, modelo, série, número ou CNPJ.')
      }
      if (!/^\d{15}$/.test(String(parsed.protocol || ''))) {
        throw new Error('O XML processado não possui protocolo de 15 dígitos.')
      }
      operation.status = 'authorized'
      operation.accessKey = parsed.accessKey || accessKey
      operation.protocol = parsed.protocol
      operation.sefazStatus = parsed.status
      operation.authorizedXml = processed.xml
      operation.authorizedAt = new Date().toISOString()
      operation.updatedAt = operation.authorizedAt
      await writeQueueState(statePath, operation)
      return { ...operation, success: true }
    }

    const errorReturn = await readMatchingReturn(folders, accessKey, [
      '-nfe.err',
      '-rec.err',
      '-pro-rec.err',
    ])
    const protocolInfo = xmlElement(errorReturn?.xml || '', 'infProt')
    const rejectedStatus = xmlValue(protocolInfo || '', 'cStat')
    if (operation.model === '65' && rejectedStatus && /^\d{3}$/.test(rejectedStatus) &&
        !AUTHORIZED_STATUSES.has(rejectedStatus)) {
      operation.status = 'rejected'
      operation.sefazStatus = rejectedStatus
      operation.message = xmlValue(protocolInfo || '', 'xMotivo') ||
        'A SEFAZ rejeitou a NFC-e.'
      operation.signedXml = String(errorReturn.xml).match(/<NFe\b[\s\S]*?<\/NFe>/)?.[0] || null
      operation.updatedAt = new Date().toISOString()
      await writeQueueState(statePath, operation)
      return { ...operation, success: false }
    }
    if (operation.model !== '65' && errorReturn) {
      operation.status = 'failed'
      operation.sefazStatus = null
      operation.message = errorReturn.xml.slice(0, 2000)
      operation.updatedAt = new Date().toISOString()
      await writeQueueState(statePath, operation)
      return { ...operation, success: false }
    }

    const situation = await readMatchingReturn(folders, accessKey, ['-sit.xml', '-sit.err'])
    const situationIsFresh = situation && operation.situationRequestedAt &&
      (await fs.promises.stat(situation.path)).mtimeMs >= Date.parse(operation.situationRequestedAt)
    if (situationIsFresh && situation.path.endsWith('-sit.xml')) {
      const status = xmlValue(situation.xml, 'cStat')
      if (AUTHORIZED_STATUSES.has(String(status))) {
        if (operation.model === '65' &&
            await rebuildAuthorizedReturn(folders, operation, situation)) {
          return reconcile(documentId)
        }
        operation.status = 'pending'
        operation.sefazStatus = status
        operation.message = 'A SEFAZ encontrou a NFC-e, mas o XML autorizado ainda não foi recebido. Não retransmita.'
      } else if (status === '217') {
        operation.status = 'not_transmitted'
        operation.sefazStatus = status
        operation.message = xmlValue(situation.xml, 'xMotivo') ||
          'A SEFAZ não encontrou a chave consultada.'
      } else {
        operation.status = 'unknown'
        operation.sefazStatus = /^\d{3}$/.test(String(status || '')) ? status : null
        operation.message = xmlValue(situation.xml, 'xMotivo') ||
          'A consulta não confirmou autorização, rejeição ou ausência da NFC-e.'
      }
      operation.numberMayHaveBeenConsumed = operation.status !== 'not_transmitted'
      operation.updatedAt = new Date().toISOString()
      await writeQueueState(statePath, operation)
      return { ...operation, success: false }
    }

    const errorMessage = errorReturn?.xml.slice(0, 2000)
    if (errorReturn || situation?.path.endsWith('-sit.err') || operation.situationRequestedAt) {
      operation.status = 'unknown'
      operation.sefazStatus = null
      operation.numberMayHaveBeenConsumed = true
      operation.message = errorMessage
        ? `O retorno do UniNFe não confirma o resultado da NFC-e. Consulte novamente antes de retransmitir. ${errorMessage}`
        : 'A consulta da NFC-e não teve retorno conclusivo. Consulte novamente antes de retransmitir.'
      operation.updatedAt = new Date().toISOString()
      await writeQueueState(statePath, operation)
      return { ...operation, success: false }
    }

    if (situation) {
      operation.status = 'unknown'
      operation.sefazStatus = null
      operation.numberMayHaveBeenConsumed = true
      operation.message = 'Foi localizado um retorno de situação antigo. Consulte novamente antes de retransmitir.'
      operation.updatedAt = new Date().toISOString()
      await writeQueueState(statePath, operation)
      return { ...operation, success: false }
    }

    operation.status = 'pending'
    operation.attempts = Number(operation.attempts || 0) + 1
    operation.updatedAt = new Date().toISOString()
    await writeQueueState(statePath, operation)
    return { ...operation, success: false }
  }

  async function requestSituation({ documentId, accessKey, model = '65', environment = 'homologacao' }) {
    if (!validAccessKey(accessKey, model)) throw new Error('Chave de acesso inválida para consulta de situação.')
    const folders = await foldersPromise
    const queueRoot = path.join(root, 'queue', documentId)
    const statePath = path.join(queueRoot, 'operation.json')
    let operation
    try {
      operation = JSON.parse(await fs.promises.readFile(statePath, 'utf8'))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      operation = operationFromAccessKey(documentId, accessKey, model, environment)
    }
    if (operation.accessKey !== accessKey || operation.model !== String(model)) {
      throw new Error('A chave consultada diverge da operação NFC-e local.')
    }
    if (operation.environment !== 'homologacao') {
      throw new Error('A recuperação automática está restrita à homologação.')
    }
    await archiveSituationReturns(folders, accessKey, queueRoot)
    const historyRoot = path.join(queueRoot, 'situation-history')
    await fs.promises.mkdir(historyRoot, { recursive: true, mode: 0o700 })
    for (const folder of [folders.envio, folders.enviados]) {
      const oldRequest = path.join(folder, `${accessKey}-ped-sit.xml`)
      try {
        await fs.promises.rename(
          oldRequest,
          path.join(historyRoot, `${Date.now()}-${path.basename(oldRequest)}`),
        )
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
    const tpAmb = '2'
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<consSitNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <tpAmb>${tpAmb}</tpAmb>
  <xServ>CONSULTAR</xServ>
  <tpEmis>1</tpEmis>
  <chNFe>${escapeXml(accessKey)}</chNFe>
</consSitNFe>`
    await writeAtomic(folders.envio, `${accessKey}-ped-sit.xml`, xml)
    operation.status = 'unknown'
    operation.situationRequestedAt = new Date().toISOString()
    operation.numberMayHaveBeenConsumed = true
    operation.message = 'Consulta de situação enviada ao UniNFe. Aguardando a SEFAZ.'
    operation.updatedAt = operation.situationRequestedAt
    await writeQueueState(statePath, operation)
    return { ...operation, status: 'pending', success: false, queryQueued: true }
  }

  async function requestStatus({ environment = 'homologacao', model = '65' }) {
    const folders = await foldersPromise
    const id = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<consStatServ versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <tpAmb>${environment === 'producao' ? '1' : '2'}</tpAmb>
  <cUF>21</cUF>
  <xServ>STATUS</xServ>
  ${String(model) === '65' ? '<mod>65</mod>' : ''}
</consStatServ>`
    await writeAtomic(folders.envio, `${id}-ped-sta.xml`, xml)
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const returnFile = await readMatchingReturn(folders, id, ['-sta.xml', '-sta.err'])
      if (returnFile) {
        const status = xmlValue(returnFile.xml, 'cStat')
        const message = xmlValue(returnFile.xml, 'xMotivo')
        if (/-sta\.err$/.test(returnFile.path) || status !== '107') {
          return { success: false, status: status || 'failed', message: message || 'O UniNFe não confirmou o serviço da SEFAZ.' }
        }
        return { success: true, status, message: message || 'Serviço disponível.', environment, model: String(model) }
      }
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    return { success: false, status: 'timeout', message: 'Tempo esgotado aguardando o retorno de status do UniNFe.' }
  }

  async function cancel({ documentId, accessKey, protocol, justification, model = '65', environment = 'homologacao', cnpj }) {
    if (!validAccessKey(accessKey, model)) throw new Error('Chave de acesso inválida para cancelamento.')
    if (!/^\d{15}$/.test(String(protocol || ''))) throw new Error('Protocolo de cancelamento inválido.')
    if (String(justification || '').trim().length < 15) throw new Error('A justificativa do cancelamento deve ter pelo menos 15 caracteres.')
    if (!/^\d{14}$/.test(String(cnpj || '').replace(/\D/g, ''))) throw new Error('CNPJ do autor do evento inválido.')

    const folders = await foldersPromise
    const eventId = `canc-${accessKey}-${crypto.randomBytes(4).toString('hex')}`
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<envEvento versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <idLote>${Date.now()}</idLote>
  <evento versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe">
    <infEvento Id="ID110111${escapeXml(accessKey)}01">
      <cOrgao>21</cOrgao>
      <tpAmb>${environment === 'producao' ? '1' : '2'}</tpAmb>
      <CNPJ>${escapeXml(String(cnpj).replace(/\D/g, ''))}</CNPJ>
      <chNFe>${escapeXml(accessKey)}</chNFe>
      <dhEvento>${new Date().toISOString().replace(/\.\d{3}Z$/, '-03:00')}</dhEvento>
      <tpEvento>110111</tpEvento>
      <nSeqEvento>1</nSeqEvento>
      <verEvento>1.00</verEvento>
      <detEvento versao="1.00">
        <descEvento>Cancelamento</descEvento>
        <nProt>${escapeXml(protocol)}</nProt>
        <xJust>${escapeXml(justification.trim())}</xJust>
      </detEvento>
    </infEvento>
  </evento>
</envEvento>`
    await writeAtomic(folders.envio, `${eventId}-ped-eve.xml`, xml)
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const result = await readMatchingReturn(folders, eventId, ['-eve.xml', '-eve.err'])
      if (result) {
        const status = xmlValue(result.xml, 'cStat')
        const message = xmlValue(result.xml, 'xMotivo')
        return {
          success: status === '135' || status === '136',
          status,
          message: message || 'Retorno do UniNFe recebido.',
          documentId,
          xmlEvent: result.xml,
        }
      }
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    return { success: false, status: 'timeout', message: 'Tempo esgotado aguardando o cancelamento pelo UniNFe.' }
  }

  async function listOperations() {
    const queueRoot = path.join(root, 'queue')
    try {
      const entries = await fs.promises.readdir(queueRoot, { withFileTypes: true })
      const operations = []
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const operation = await reconcile(entry.name)
        if (operation) operations.push(operation)
      }
      return operations.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
  }

  async function status() {
    const folders = await foldersPromise
    const executableNames = process.platform === 'win32'
      ? ['UniNFe.exe', 'UniNFeMonitor.exe']
      : []
    let processRunning = false
    try {
      if (process.platform === 'win32') {
        const { execFile } = require('node:child_process')
        const util = require('node:util')
        const execFileAsync = util.promisify(execFile)
        const { stdout } = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command',
            "Get-Process UniNFe,UniNFeServico -ErrorAction SilentlyContinue | Select-Object -First 1 | ConvertTo-Json -Compress"],
          { windowsHide: true },
        )
        processRunning = Boolean(stdout.trim())
      }
    } catch {
      processRunning = false
    }
    return {
      provider: 'UniNFe Monitor',
      root,
      folders,
      processRunning,
      configuredFolders: Boolean(await fs.promises.stat(folders.root).catch(() => null)),
    }
  }

  return {
    prepare,
    prepareXml,
    sendPrepared,
    submitXml,
    reconcile,
    requestSituation,
    requestStatus,
    cancel,
    listOperations,
    status,
  }
}

function buildUnsignedNfceXml(body) {
  const issuer = body?.issuer && typeof body.issuer === 'object' ? body.issuer : null
  const configuration = body?.configuration && typeof body.configuration === 'object'
    ? body.configuration
    : null
  const sale = body?.sale && typeof body.sale === 'object' ? body.sale : null
  if (!issuer || !configuration || !sale) {
    throw new Error('Informe emitente, configuração e venda para preparar a NFC-e.')
  }
  if (!['homologacao', 'producao'].includes(configuration.environment)) {
    throw new Error('Selecione um ambiente NFC-e válido.')
  }
  const built = fiscal.buildNfceHomologationPayload({
    sale,
    company: {
      cnpj: String(issuer.cnpj || '').replace(/\D/g, ''),
      legalName: issuer.legalName,
      tradeName: issuer.tradeName,
      stateRegistration: issuer.stateRegistration,
      street: issuer.street,
      number: issuer.number,
      complement: issuer.complement,
      neighborhood: issuer.neighborhood,
      city: issuer.city,
      uf: String(issuer.uf || '').toUpperCase(),
      postalCode: issuer.postalCode,
      municipalityCode: issuer.municipalityCode,
      phone: issuer.phone,
    },
    configuration: {
      environment: configuration.environment,
      crt: configuration.crt,
      series: configuration.series,
      number: configuration.number,
      naturezaOperacao: configuration.naturezaOperacao,
    },
  })
  if (!built.valid) {
    throw new Error(`Dados fiscais da venda incompletos: ${built.missing.join('; ')}.`)
  }
  return {
    xml: new DefaultXmlBuilder().build(built.nfe),
    nfe: built.nfe,
    cnpj: built.cnpj,
    series: built.serie,
    number: built.numero,
  }
}

function buildUnsignedNfeXml(body) {
  const issuer = body?.issuer && typeof body.issuer === 'object' ? body.issuer : null
  const recipient = body?.recipient && typeof body.recipient === 'object' ? body.recipient : null
  const configuration = body?.configuration && typeof body.configuration === 'object'
    ? body.configuration
    : null
  const sale = body?.sale && typeof body.sale === 'object' ? body.sale : null
  if (!issuer || !recipient || !configuration || !sale) {
    throw new Error('Informe emitente, destinatário, configuração e venda para preparar a NF-e.')
  }
  const built = fiscal.buildNfeHomologationPayload({
    sale,
    company: {
      cnpj: issuer.cnpj,
      legalName: issuer.legalName,
      tradeName: issuer.tradeName,
      stateRegistration: issuer.stateRegistration,
      street: issuer.street,
      number: issuer.number,
      complement: issuer.complement,
      neighborhood: issuer.neighborhood,
      city: issuer.city,
      uf: issuer.uf,
      postalCode: issuer.postalCode,
      municipalityCode: issuer.municipalityCode,
      phone: issuer.phone,
    },
    recipient,
    configuration: {
      environment: 'homologacao',
      crt: configuration.crt,
      series: configuration.series,
      number: configuration.number,
      consumidorFinal: configuration.consumidorFinal,
      presencaComprador: configuration.presencaComprador,
      naturezaOperacao: configuration.naturezaOperacao,
    },
  })
  if (!built.valid) {
    throw new Error(`Dados fiscais da venda incompletos: ${built.missing.join('; ')}.`)
  }
  return {
    xml: new DefaultXmlBuilder().build(built.nfe),
    nfe: built.nfe,
    cnpj: built.cnpj,
    series: built.serie,
    number: built.numero,
  }
}

module.exports = {
  buildAutoConfiguration,
  buildUnsignedNfceXml,
  buildUnsignedNfeXml,
  createAdapter,
  escapeXml,
  validAccessKey,
}
