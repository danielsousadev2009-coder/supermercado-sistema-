// Servidor HTTP do bridge local do desktop (extraído de main.cjs na Fase 0/C7).
// Sem dependências de Electron: tudo que toca sistema operacional, fiscal ou
// armazenamento seguro entra por `deps`, o que permite testes comportamentais
// com HTTP real em porta efêmera e mocks. O estado mutável compartilhado com o
// processo principal vive em `state` (passado por referência).
const crypto = require('node:crypto')
const http = require('node:http')
const {
  createSupabaseReservationClient,
  validateReservationAgainstPayload,
} = require('./fiscal-reservation.cjs')

function readJson(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const fail = error => { if (!settled) { settled = true; reject(error) } }
    request.on('data', chunk => {
      size += chunk.length
      if (size > 10 * 1024 * 1024) {
        request.destroy()
        fail(new Error('Corpo muito grande'))
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (settled) return
      settled = true
      const body = Buffer.concat(chunks).toString('utf8')
      if (!body) return resolve({})
      try { resolve(JSON.parse(body)) } catch (error) { reject(error) }
    })
    request.on('error', fail)
  })
}

function sendJson(response, status, payload) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Headers': 'Content-Type, X-Supermarket-Bridge-Token',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    Vary: 'Origin',
  }
  if (response.bridgeOrigin) headers['Access-Control-Allow-Origin'] = response.bridgeOrigin
  response.writeHead(status, headers)
  response.end(JSON.stringify(payload))
}


// Host precisa ser o próprio bridge (127.0.0.1/localhost na porta ativa);
// qualquer outro Host indica DNS rebinding ou proxy e é recusado.
function isAllowedHost(host, expectedPort) {
  if (typeof host !== 'string') return false
  const match = /^(127\.0\.0\.1|localhost)(?::(\d{1,5}))?$/i.exec(host.trim())
  if (!match) return false
  if (match[2] && expectedPort && Number(match[2]) !== Number(expectedPort)) return false
  return true
}

function isValidBridgeToken(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) return false
  const providedBuffer = Buffer.from(provided)
  const expectedBuffer = Buffer.from(expected)
  if (providedBuffer.length !== expectedBuffer.length) return false
  return crypto.timingSafeEqual(providedBuffer, expectedBuffer)
}

function createBridgeServer({ token, allowedOrigins, deps, state }) {
  const fiscal = deps.fiscal
  const logger = deps.logger || console


  // Fase 1: o bridge so emite para reserva validada no banco. A sessao
  // Supabase vem da pagina (proprietario logado) e nunca e logada.
  async function validateFiscalReservation(body, expected) {
    const client = deps.reservationClientFactory
      ? deps.reservationClientFactory(body.supabase)
      : createSupabaseReservationClient(body.supabase, { fetchFn: deps.fetchFn })
    const reservation = await client.getReservation(expected.documentId)
    const validation = validateReservationAgainstPayload(reservation, expected)
    if (!validation.valid) {
      const error = new Error(
        `Reserva fiscal divergente: ${validation.errors.join('; ')}. Nenhuma nota foi transmitida.`,
      )
      error.statusCode = 409
      error.reservationErrors = validation.errors
      throw error
    }
    return { client, reservation }
  }

  function saleExpectations(body) {
    const sale = body.sale && typeof body.sale === 'object' ? body.sale : {}
    const items = Array.isArray(sale.items) ? sale.items : []
    const payments = Array.isArray(sale.payments) ? sale.payments : []
    return {
      saleId: sale.id || null,
      saleTotal: Number(sale.total),
      itemsCount: items.length,
      itemsTotal: items.reduce((sum, item) => sum + Number(item.total || 0), 0),
      paymentsTotal: payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
    }
  }


  // Lock por documentId: duas requisicoes simultaneas para o mesmo documento
  // (duplo clique, retry da pagina, outra aba) nunca transmitem/consultam em
  // paralelo. A segunda recebe 409 'transmission_error' (estado incerto,
  // numero pode ter sido consumido) — nunca 'not_transmitted', que liberaria
  // a numeracao enquanto a primeira ainda esta em voo.
  const fiscalDocumentLocks = new Set()
  function acquireFiscalDocumentLock(documentId, response) {
    if (fiscalDocumentLocks.has(documentId)) return null
    fiscalDocumentLocks.add(documentId)
    let released = false
    let handlerDone = false
    const release = () => {
      if (released) return
      released = true
      fiscalDocumentLocks.delete(documentId)
    }
    // Nunca liberar em 'close' com o handler em voo: o cliente pode
    // desconectar com a transmissao acontecendo e uma segunda requisicao
    // transmitiria em paralelo. Mas depois que o handler termina, 'close'
    // libera (antes o lock vazava para sempre se a resposta nao terminava
    // com 'finish', travando o documento ate reiniciar o app).
    response.once('finish', release)
    response.once('close', () => { if (handlerDone || response.writableEnded) release() })
    return () => { handlerDone = true; release() }
  }

  // Rotas fiscais sensiveis exigem confirmacao NATIVA (dialogo do app,
  // fora da pagina) ou nao executam: pagina comprometida nao manifesta
  // nota nem troca/limpa CSC/A1 sozinha. Sem o dep, fail-closed.
  async function confirmSensitiveAction(action, detail) {
    if (typeof deps.confirmSensitiveAction !== 'function') return false
    try {
      return await deps.confirmSensitiveAction({ action, detail }) === true
    } catch {
      return false
    }
  }
  function sensitiveActionCancelled(response, what) {
    return sendJson(response, 403, {
      success: false,
      status: 'cancelled',
      error: `${what} não confirmado no aplicativo desktop. Nada foi alterado.`,
    })
  }
  function fiscalDocumentBusy(response, model) {
    return sendJson(response, 409, {
      success: false,
      status: 'transmission_error',
      model,
      error: 'Já existe uma transmissão ou consulta em andamento para este documento. ' +
        'Aguarde terminar e consulte a situação; não retransmita.',
      numberMayHaveBeenConsumed: true,
    })
  }
  // Com XML assinado vinculado ao documento, 'not_transmitted' e proibido:
  // a transmissao pode ter acontecido. Coage qualquer resultado assim para
  // estado incerto consultavel.
  function coerceNotTransmittedAfterSignedXml(result, signedXmlAttached) {
    if (result && !result.success && result.status === 'not_transmitted' &&
        (signedXmlAttached || result.signedXml || result.accessKey)) {
      return {
        ...result,
        status: 'transmission_error',
        numberMayHaveBeenConsumed: true,
        error: `${result.error || 'Falha após vincular o XML assinado.'} ` +
          'Como o XML assinado já está vinculado ao documento, a nota pode ter ' +
          'sido transmitida: consulte a situação pela chave; não retransmita.',
      }
    }
    return result
  }



  const server = http.createServer(async (request, response) => {
  // Fase 0/C1: Host válido (anti DNS rebinding) + Origin só como CORS +
  // token obrigatório em todas as rotas. A única exceção é o preflight
  // OPTIONS, que por especificação não carrega credenciais.
  if (!isAllowedHost(request.headers.host, state.activeBridgePort)) {
    return sendJson(response, 403, { error: 'Host não autorizado' })
  }
  const origin = request.headers.origin
  if (origin && !allowedOrigins.has(origin)) {
    return sendJson(response, 403, { error: 'Origem não autorizada' })
  }
  response.bridgeOrigin = origin
  if (request.method === 'OPTIONS') {
    const preflightHeaders = {
      'Access-Control-Allow-Headers': 'Content-Type, X-Supermarket-Bridge-Token',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      Vary: 'Origin',
    }
    if (origin) preflightHeaders['Access-Control-Allow-Origin'] = origin
    if (request.headers['access-control-request-private-network'] === 'true') {
      preflightHeaders['Access-Control-Allow-Private-Network'] = 'true'
    }
    response.writeHead(204, preflightHeaders)
    return response.end()
  }
  if (!isValidBridgeToken(request.headers['x-supermarket-bridge-token'], token)) {
    return sendJson(response, 401, { error: 'Não autenticado' })
  }
  const url = new URL(request.url || '/', 'http://127.0.0.1')
  if (request.method === 'GET' && url.pathname === '/diagnostics/history') {
    try {
      const reports = await deps.readDiagnosticHistory(deps.appInfo.getUserDataPath())
      return sendJson(response, 200, { reports })
    } catch (error) {
      return sendJson(response, 500, {
        error: error instanceof Error ? error.message : 'Não foi possível ler o histórico local.',
      })
    }
  }
  if (request.method === 'POST' && url.pathname === '/diagnostics/run') {
    try {
      const body = await readJson(request)
      const expectedCnpj = String(body.expectedCnpj || '').replace(/\D/g, '')
      if (expectedCnpj && !/^\d{14}$/.test(expectedCnpj)) {
        return sendJson(response, 400, { error: 'O CNPJ do emitente informado para comparação é inválido.' })
      }
      const contextChecks = Array.isArray(body.contextChecks) ? body.contextChecks : []
      if (contextChecks.length > 20) {
        return sendJson(response, 400, { error: 'O contexto do diagnóstico contém verificações demais.' })
      }
      const startedAt = new Date().toISOString()
      const diagnosticUf = typeof body.uf === 'string' ? body.uf.toUpperCase() : ''
      const diagnosticEnvironment = body.environment === 'producao' ? 'producao' : 'homologacao'
      const desktopChecks = await deps.runDesktopDiagnosticChecks(expectedCnpj, {
        uf: diagnosticUf,
        environment: diagnosticEnvironment,
        printerName: typeof body.printerName === 'string' ? body.printerName : '',
      })
      const report = deps.sanitizeReport({
        id: crypto.randomUUID(),
        startedAt,
        completedAt: new Date().toISOString(),
        platform: deps.appInfo.platform,
        platformVersion: deps.appInfo.osVersion(),
        electronVersion: deps.appInfo.electronVersion || 'unknown',
        environment: diagnosticEnvironment,
        productionEnabled: diagnosticEnvironment === 'producao',
        nfeTransmitted: false,
        numberReserved: false,
        checks: [...contextChecks, ...desktopChecks],
      })
      const reports = await deps.saveDiagnosticReport(deps.appInfo.getUserDataPath(), report)
      return sendJson(response, 200, { success: true, report, reports })
    } catch (error) {
      return sendJson(response, 500, {
        success: false,
        error: error instanceof Error ? error.message : 'Não foi possível executar o diagnóstico local.',
      })
    }
  }
  if (request.method === 'GET' && url.pathname === '/health') {
    return sendJson(response, 200, {
      status: 'online',
      bridge: 'supermarket-desktop',
      version: deps.appInfo.getVersion(),
      port: state.activeBridgePort,
      model: '65',
      environment: 'configurado-na-tela-fiscal',
      printer: deps.appInfo.platform === 'win32' ? 'detectable' : 'unsupported_platform',
      scale: 'not_detected',
    })
  }
  if (request.method === 'GET' && url.pathname === '/printers') {
    try { return sendJson(response, 200, { printers: await deps.listWindowsPrinters() }) }
    catch (error) { return sendJson(response, 500, { error: error.message }) }
  }
  if (request.method === 'GET' && url.pathname === '/scale/status') {
    if (!state.scale.port) {
      return sendJson(response, 200, { connected: false, port: null, stable: false, weight: null })
    }
    return sendJson(response, 200, {
      connected: state.scale.port.isOpen,
      port: state.scale.port.path || null,
      stable: state.scale.stable,
      weight: state.scale.weight,
    })
  }
  if (request.method === 'GET' && url.pathname === '/scale/ports') {
    try {
      if (deps.appInfo.platform !== 'win32') {
        return sendJson(response, 200, { ports: [] })
      }
      const script = '[System.IO.Ports.SerialPort]::GetPortNames() | ConvertTo-Json -Compress'
      const { stdout } = await deps.execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
      if (!stdout.trim()) return sendJson(response, 200, { ports: [] })
      const parsed = JSON.parse(stdout)
      const names = Array.isArray(parsed) ? parsed : [parsed]
      return sendJson(response, 200, { ports: names.map(name => ({ path: name })) })
    } catch (error) {
      return sendJson(response, 501, { error: 'Não foi possível listar portas COM: ' + error.message })
    }
  }
  if (request.method === 'POST' && url.pathname === '/scale/connect') {
    try {
      const body = await readJson(request)
      if (!body.port) return sendJson(response, 400, { error: 'Porta COM obrigatória' })
      if (state.scale.process) state.scale.process.kill()
      state.scale.buffer = ''
      state.scale.stable = false
      state.scale.weight = null
      if (deps.appInfo.platform !== 'win32') {
        return sendJson(response, 501, { error: 'Balança disponível apenas no Windows' })
      }
      const baudRate = Number(body.baudRate || 9600)
      const script = [
        `$port = New-Object System.IO.Ports.SerialPort('${body.port.replaceAll("'", "''")}',${baudRate},'None',8,'One')`,
        '$port.ReadTimeout=1000',
        '$port.Open()',
        'while($port.IsOpen){ try { $line=$port.ReadLine(); Write-Output $line } catch { } }',
      ].join(';')
      state.scale.process = deps.spawnProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
      state.scale.process.stdout.on('data', chunk => {
        const line = chunk.toString('ascii')
        const match = line.match(/[-+]?\d+[.,]\d+/)
        if (!match) return
        const value = Number(match[0].replace(',', '.'))
        if (!Number.isFinite(value)) return
        state.scale.weight = value >= 100 ? value / 1000 : value
        state.scale.stable = !/unstable|invalid|err/i.test(line)
      })
      state.scale.process.on('exit', () => {
        state.scale.process = null
        state.scale.port = null
        state.scale.stable = false
      })
      state.scale.port = { isOpen: true, path: body.port }
      return sendJson(response, 200, { connected: true, port: body.port })
    } catch (error) {
      return sendJson(response, 501, { error: error.message })
    }
  }
  if (request.method === 'POST' && url.pathname === '/printer/test') {
    try {
      const body = await readJson(request)
      const printer = await deps.printWindowsText(body.printerName, 'SUPERMARKET\r\nTeste de impressao\r\n')
      return sendJson(response, 200, { success: true, printer })
    } catch (error) {
      return sendJson(response, 501, { success: false, error: error.message })
    }
  }
  if (request.method === 'POST' && url.pathname === '/printer/receipt') {
    try {
      const body = await readJson(request)
      const sale = body.sale || {}
      const items = Array.isArray(sale.items) ? sale.items : []
      const text = typeof sale.receiptText === 'string' && sale.receiptText.trim()
        ? sale.receiptText
        : [
        'SUPERMARKET',
        'COMPROVANTE NAO FISCAL',
        sale.number ? `Venda: ${sale.number}` : 'Comprovante',
        new Date().toLocaleString('pt-BR'),
        '------------------------------------------------',
        ...items.map(item => `${item.quantity} x ${item.name} - ${item.total}`),
        '------------------------------------------------',
        `TOTAL: ${sale.total || 'R$ 0,00'}`,
        '',
        '',
        ].join('\r\n')
      const printer = await deps.printWindowsText(body.printerName, text)
      return sendJson(response, 200, { success: true, printer })
    } catch (error) {
      return sendJson(response, 501, { success: false, error: error.message })
    }
  }
  if (request.method === 'POST' && url.pathname === '/printer/danfe-pdf') {
    try {
      const body = await readJson(request)
      // Caminho certo: XML autorizado -> HTML termico branco/preto.
      // Imprimir o PDF pelo visualizador do Chromium imprime o fundo
      // escuro do visualizador (retangulo preto gigante na termica).
      if (typeof body.authorizedXml === 'string' && body.authorizedXml.includes('<infNFe')) {
        if (body.authorizedXml.length > 2 * 1024 * 1024) {
          return sendJson(response, 400, { success: false, error: 'XML autorizado grande demais.' })
        }
        if (typeof deps.printWindowsDanfeHtml !== 'function') {
          return sendJson(response, 501, { success: false, error: 'Impressão de DANFE indisponível neste computador.' })
        }
        const printer = await deps.printWindowsDanfeHtml(body.printerName, body.authorizedXml, body.displayItems, body.displayTradeName)
        return sendJson(response, 200, { success: true, printer })
      }
      const danfeBase64 = typeof body.danfeBase64 === 'string' ? body.danfeBase64 : ''
      if (!danfeBase64 || danfeBase64.length > 8 * 1024 * 1024 ||
          !/^[A-Za-z0-9+/=\s]+$/.test(danfeBase64)) {
        return sendJson(response, 400, { success: false, error: 'DANFE em PDF inválido.' })
      }
      const pdf = Buffer.from(danfeBase64, 'base64')
      if (pdf.length < 5 || pdf.subarray(0, 4).toString('ascii') !== '%PDF') {
        return sendJson(response, 400, { success: false, error: 'O arquivo do DANFE não é um PDF.' })
      }
      if (typeof deps.printWindowsPdf !== 'function') {
        return sendJson(response, 501, { success: false, error: 'Impressão de DANFE indisponível neste computador.' })
      }
      const printer = await deps.printWindowsPdf(body.printerName, pdf)
      return sendJson(response, 200, { success: true, printer })
    } catch (error) {
      return sendJson(response, 501, { success: false, error: error.message })
    }
  }
  if (request.method === 'GET' && url.pathname === '/fiscal/status') {
    return sendJson(response, 200, {
      status: state.fiscalStatus,
      provider: '@brasil-fiscal/nfe',
      environment: 'configurado-na-tela-fiscal',
      capabilities: {
        // NF-e modelo 55 fora de uso (Daniel, 25/12): sem rota de emissao;
        // DF-e de entrada (distribute/manifest) continua.
        nfe: false,
        nfe_signature_diagnostic: false,
        nfe_status_service: false,
        nfe_emission: false,
        nfe_blockers: [],
        nfce: true,
        nfce_emission: true,
        nfce_status_service: true,
        xml_generation: true,
        digital_signature: true,
        transmission: true,
        authorization: true,
        danfe: true,
        contingency: false,
      },
    })
  }
  if (request.method === 'GET' && url.pathname === '/fiscal/nfe/certificate/status') {
    try {
      const certificate = await deps.loadLocalNfeCertificate()
      let certificateMetadata = null
      if (certificate) {
        const validation = fiscal.validateCertificate(
          certificate.certificateBase64,
          certificate.password,
        )
        const certificateCnpj = String(validation.cnpj || '').replace(/\D/g, '')
        const cnpjMatches = /^\d{14}$/.test(certificateCnpj) &&
          certificateCnpj === certificate.cnpj
        const warnings = [...(validation.warnings || [])]
        if (!cnpjMatches) warnings.push('O CNPJ do certificado não corresponde ao emitente salvo.')
        certificateMetadata = {
          valid: validation.valid && validation.hasCnpj && validation.hasClientAuth && cnpjMatches,
          subject: validation.subject,
          issuer: validation.issuer,
          cnpj: certificateCnpj,
          validFrom: validation.validFrom?.toISOString() || null,
          expiresAt: validation.expiresAt?.toISOString() || null,
          isIcpBrasil: validation.isIcpBrasil,
          hasClientAuth: validation.hasClientAuth,
          warnings,
          errors: validation.errors || [],
        }
      }
      return sendJson(response, 200, {
        configured: Boolean(certificate),
        certificate: certificateMetadata,
      })
    } catch (error) {
      return sendJson(response, 500, {
        configured: false,
        error: error instanceof Error ? error.message : 'Falha ao consultar certificado local.',
      })
    }
  }
  if (request.method === 'POST' && url.pathname === '/fiscal/nfe/certificate/configure') {
    try {
      const body = await readJson(request)
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.hasOwn(body, 'certificateBase64') ||
          Object.hasOwn(body, 'password') ||
          Object.hasOwn(body, 'certificatePassword')) {
        return sendJson(response, 400, {
          success: false,
          error: 'O frontend não pode enviar arquivo ou senha do certificado.',
        })
      }
      const certificate = await deps.configureLocalNfeCertificate(body.cnpj)
      if (!certificate) {
        return sendJson(response, 200, {
          success: false,
          cancelled: true,
          error: 'Seleção de certificado cancelada.',
        })
      }
      return sendJson(response, 200, { success: true, configured: true, certificate })
    } catch (error) {
      return sendJson(response, 400, {
        success: false,
        error: error instanceof Error ? error.message : 'Não foi possível configurar o A1 localmente.',
      })
    }
  }
  if (request.method === 'POST' && url.pathname === '/fiscal/nfe/certificate/clear') {
    try {
      if (!await confirmSensitiveAction('certificate-clear',
        'Remover o certificado A1 guardado neste computador?')) {
        return sensitiveActionCancelled(response, 'Remoção do certificado A1')
      }
      await deps.clearLocalNfeCertificate()
      return sendJson(response, 200, { success: true, configured: false })
    } catch (error) {
      return sendJson(response, 500, {
        success: false,
        error: error instanceof Error ? error.message : 'Não foi possível remover o certificado local.',
      })
    }
  }
  if (request.method === 'POST' && url.pathname === '/fiscal/nfe/distribute') {
    try {
      const body = await readJson(request)
      const requestValidation = fiscal.validateNfeDistributionRequest(body)
      if (!requestValidation.valid) {
        return sendJson(response, 400, {
          success: false,
          status: 'blocked',
          error: requestValidation.error,
        })
      }
      const localCertificate = await deps.loadLocalNfeCertificate()
      if (!localCertificate) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'Configure o certificado A1 criptografado neste aplicativo antes de sincronizar.',
        })
      }
      const certificate = fiscal.validateCertificate(localCertificate.certificateBase64, localCertificate.password)
      if (!certificate.valid || !certificate.hasCnpj) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'Informe um certificado A1 válido que contenha o CNPJ do emitente.',
          details: certificate.errors,
        })
      }
      if (certificate.cnpj && certificate.cnpj.replace(/\D/g, '') !== requestValidation.cnpj) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'O CNPJ do certificado não corresponde ao CNPJ do emitente.',
        })
      }

      const provider = fiscal.createNfeDistributionProvider()
      const config = {
        model: 'nfe-distribuicao',
        cnpj: requestValidation.cnpj,
        uf: requestValidation.uf,
        environment: requestValidation.environment,
        certificadoBase64: localCertificate.certificateBase64,
        certificadoSenha: localCertificate.password,
      }
      // Fase 2: por chave baixa o XML completo de uma nota (após ciência);
      // por NSU pagina os documentos novos. Itens vão enriquecidos com os
      // dados interpretados para a web gravar nota e itens já preenchidos.
      if (requestValidation.mode === 'chave') {
        const item = await provider.consultarPorChave({
          config,
          chaveNfe: requestValidation.accessKey,
        })
        const itens = item ? [fiscal.dfeEntry.enrichDistributionItem(item)] : []
        return sendJson(response, 200, {
          success: true,
          environment: requestValidation.environment,
          mode: 'chave',
          cStat: itens.length ? '138' : '137',
          message: itens.length
            ? 'XML da nota baixado da SEFAZ.'
            : 'A SEFAZ ainda não liberou o XML completo desta nota. Dê ciência da operação e tente de novo em alguns minutos.',
          itens,
        })
      }
      const result = await provider.consultarDFe({
        config,
        ultNSU: requestValidation.ultNSU,
        filtros: { modelo: '55' },
      })
      const classification = fiscal.dfeEntry.classifyDistributionPage(result)
      return sendJson(response, 200, {
        success: true,
        environment: requestValidation.environment,
        mode: 'nsu',
        ...result,
        itens: (result.itens || []).map(item => fiscal.dfeEntry.enrichDistributionItem(item)),
        cStat: classification.cStat,
        cooldownMs: classification.cooldownMs,
        message: classification.message,
      })
    } catch (error) {
      logger.error('[Fiscal DF-e distribution]', error)
      return sendJson(response, 502, {
        success: false,
        status: 'distribution_failed',
        error: error instanceof Error ? error.message : 'Falha ao consultar documentos na SEFAZ.',
      })
    }
  }
  // Fase 2: manifestação do destinatário. Evento fiscal assinado com o A1
  // local; só por ação explícita da tela (a web nunca chama sozinha, exceto
  // ciência quando a usuária clica em baixar o XML completo).
  if (request.method === 'POST' && url.pathname === '/fiscal/nfe/manifest') {
    try {
      const body = await readJson(request)
      const requestValidation = fiscal.dfeEntry.validateManifestationRequest(body)
      if (!requestValidation.valid) {
        return sendJson(response, 400, {
          success: false,
          status: 'blocked',
          error: requestValidation.error,
        })
      }
      const localCertificate = await deps.loadLocalNfeCertificate()
      if (!localCertificate) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'Configure o certificado A1 criptografado neste aplicativo antes de manifestar.',
        })
      }
      const certificate = fiscal.validateCertificate(localCertificate.certificateBase64, localCertificate.password)
      if (!certificate.valid || !certificate.hasCnpj) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'Informe um certificado A1 válido que contenha o CNPJ da loja.',
          details: certificate.errors,
        })
      }
      if (certificate.cnpj && certificate.cnpj.replace(/\D/g, '') !== requestValidation.cnpj) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'O CNPJ do certificado não corresponde ao CNPJ da loja.',
        })
      }
      if (!await confirmSensitiveAction('manifest',
        `Manifestar nota (${requestValidation.type}) em ${requestValidation.environment}, chave ${requestValidation.accessKey}?`)) {
        return sensitiveActionCancelled(response, 'Manifestação')
      }
      const result = await fiscal.manifestIncomingNfe({
        environment: requestValidation.environment,
        type: requestValidation.type,
        accessKey: requestValidation.accessKey,
        cnpj: requestValidation.cnpj,
        justification: requestValidation.justification,
        certificadoBase64: localCertificate.certificateBase64,
        certificadoSenha: localCertificate.password,
      })
      // So cStat de registro (135/136) ou duplicidade do mesmo evento
      // (573, sucesso idempotente) e sucesso; outro cStat nao marca a
      // nota como manifestada.
      if (!['135', '136', '573'].includes(String(result.cStat || ''))) {
        return sendJson(response, 502, {
          success: false,
          status: 'manifestation_not_registered',
          cStat: result.cStat || null,
          error: `A SEFAZ respondeu cStat ${result.cStat || '—'} sem registrar a manifestação` +
            (result.xMotivo ? `: ${result.xMotivo}` : '.'),
        })
      }
      return sendJson(response, 200, {
        success: true,
        environment: requestValidation.environment,
        type: requestValidation.type,
        ...result,
      })
    } catch (error) {
      logger.error('[Fiscal DF-e manifestation]', error)
      return sendJson(response, 502, {
        success: false,
        status: 'manifestation_failed',
        error: error instanceof Error ? error.message : 'Falha ao manifestar a nota na SEFAZ.',
      })
    }
  }
  // DANFE em PDF a partir do XML guardado (entrada DF-e ou nota emitida).
  // Geração local: sem certificado, sem SEFAZ, sem consumir numeração.
  if (request.method === 'POST' && url.pathname === '/fiscal/danfe') {
    try {
      const body = await readJson(request)
      const result = await fiscal.generateDanfePdf({
        xml: body?.xml,
        accessKey: body?.accessKey,
      })
      if (!result.success) {
        return sendJson(response, 400, result)
      }
      return sendJson(response, 200, result)
    } catch (error) {
      logger.error('[Fiscal DANFE]', error)
      return sendJson(response, 502, {
        success: false,
        status: 'danfe_failed',
        error: error instanceof Error ? error.message : 'Falha ao gerar o DANFE em PDF.',
      })
    }
  }
  if (request.method === 'POST' && url.pathname === '/fiscal/nfe/consult') {
    try {
      const body = await readJson(request)
      const documentId = String(body.documentId || '')
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(documentId)) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_request',
          error: 'Documento NF-e reservado inválido.',
        })
      }
      if (!acquireFiscalDocumentLock(documentId, response)) {
        return fiscalDocumentBusy(response, '55')
      }
      const accessKey = String(body.accessKey || '')
      if (!/^\d{44}$/.test(accessKey) || typeof body.signedXml !== 'string' || !body.signedXml) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_request',
          error: 'Informe a chave de acesso e o XML assinado da NF-e reservada.',
        })
      }
      const localCertificate = await deps.loadLocalNfeCertificate()
      if (!localCertificate) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'Configure o certificado A1 criptografado neste aplicativo antes de consultar.',
        })
      }
      if (localCertificate.cnpj !== accessKey.slice(6, 20)) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'O certificado A1 local não corresponde ao CNPJ da chave informada.',
        })
      }
      const result = await fiscal.consultNfeHomologation({
        accessKey,
        signedXml: body.signedXml,
        documentId,
        certificadoBase64: localCertificate.certificateBase64,
        certificadoSenha: localCertificate.password,
      })
      if (result.success) {
        try {
          result.localDocuments = await deps.storeAuthorizedNfeDocuments(result)
        } catch (storageError) {
          result.localStorageError = storageError instanceof Error
            ? storageError.message
            : 'Não foi possível salvar os documentos fiscais localmente.'
        }
      }
      return sendJson(response, 200, result)
    } catch (error) {
      logger.error('[Fiscal NF-e consultation]', error instanceof Error ? error.message : 'Falha inesperada.')
      return sendJson(response, 502, {
        success: false,
        status: 'consultation_failed',
        error: error instanceof Error ? error.message : 'Falha ao consultar a situação da NF-e.',
      })
    }
  }

  if (request.method === 'POST' && url.pathname === '/fiscal/nfce/status') {
    try {
      const body = await readJson(request)
      const requestValidation = fiscal.validateNfceConnectionRequest(body)
      if (!requestValidation.valid) {
        return sendJson(response, 400, {
          success: false,
          status: 'blocked',
          model: '65',
          error: requestValidation.error,
        })
      }
      const localCertificate = await deps.loadLocalNfeCertificate()
      if (!localCertificate) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          model: '65',
          error: 'Configure o certificado A1 criptografado neste aplicativo antes de testar.',
        })
      }
      if (localCertificate.cnpj !== requestValidation.cnpj) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          model: '65',
          error: 'O certificado A1 local não corresponde ao CNPJ emitente.',
        })
      }
      const csc = await deps.loadLocalNfceCsc(requestValidation.environment)
      const result = await fiscal.testNfceConnection({
        certificadoBase64: localCertificate.certificateBase64,
        certificadoSenha: localCertificate.password,
        cnpj: requestValidation.cnpj,
        uf: requestValidation.uf,
        environment: requestValidation.environment,
        productionConfirmed: body.productionConfirmed,
        deps: csc ? { cscId: csc.cscId, csc: csc.csc } : {},
      })
      return sendJson(response, result.success ? 200 : 502, {
        ...result,
        sefazStatus: result.status,
        cscConfigured: Boolean(csc),
        cscSharedLegacy: Boolean(csc?.sharedLegacy),
      })
    } catch (error) {
      return sendJson(response, 502, {
        success: false,
        status: 'connection_failed',
        model: '65',
        error: error instanceof Error ? error.message : 'Falha ao consultar o serviço NFC-e da SEFAZ.',
        errorCategory: fiscal.classifyNfeConnectionError(error),
      })
    }
  }
  if (request.method === 'POST' && url.pathname === '/fiscal/nfce/authorize') {
    try {
      const body = await readJson(request)
      const documentId = String(body.documentId || '')
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(documentId)) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_request',
          model: '65',
          error: 'Reserve um documento NFC-e antes de transmitir.',
        })
      }
      if (!acquireFiscalDocumentLock(documentId, response)) {
        return fiscalDocumentBusy(response, '65')
      }
      const built = fiscal.buildNfcePayload(body)
      if (!built.valid) {
        return sendJson(response, 400, {
          success: false,
          status: 'missing_tax_data',
          model: '65',
          missing: built.missing,
          error: 'Complete os campos fiscais indicados; nenhuma NFC-e foi transmitida.',
        })
      }
      const validation = fiscal.validateNfceRequest({
        environment: body.configuration?.environment,
        productionConfirmed: body.configuration?.productionConfirmed,
        crt: body.configuration?.crt,
        nfce: built.nfce,
      })
      if (!validation.valid) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_nfce',
          model: '65',
          ...(validation.missing ? { missing: validation.missing } : {}),
          error: validation.error,
        })
      }
      const localCertificate = await deps.loadLocalNfeCertificate()
      if (!localCertificate) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          model: '65',
          error: 'Configure o certificado A1 criptografado neste aplicativo antes de emitir.',
        })
      }
      if (localCertificate.cnpj !== built.cnpj) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          model: '65',
          error: 'O certificado A1 local não corresponde ao CNPJ emitente.',
        })
      }
      const csc = await deps.loadLocalNfceCsc(built.environment)
      if (!csc) {
        return sendJson(response, 400, {
          success: false,
          status: 'missing_csc',
          model: '65',
          error: `Configure o CSC da NFC-e de ${built.environment} neste computador antes de emitir. ` +
            'O CSC é diferente em homologação e produção.',
        })
      }
      if (built.environment === 'producao' && csc.sharedLegacy) {
        return sendJson(response, 400, {
          success: false,
          status: 'missing_csc',
          model: '65',
          error: 'O CSC salvo é antigo e sem ambiente definido. Salve o CSC de produção ' +
            'na tela Fiscal antes de emitir em produção, para não usar o CSC errado.',
        })
      }
      const { client: reservationClient, reservation } = await validateFiscalReservation(body, {
        documentId,
        documentType: 'nfce',
        environment: built.environment,
        series: built.serie,
        number: built.numero,
        cnpj: built.cnpj,
        crt: body.configuration?.crt,
        ...saleExpectations(body),
      })
      if (built.environment === 'producao' && deps.confirmProductionEmission) {
        const confirmed = await deps.confirmProductionEmission({
          model: '65',
          series: built.serie,
          number: built.numero,
          saleTotal: reservation.sale_snapshot?.sale?.total ?? body.sale?.total,
          cnpj: built.cnpj,
        })
        if (!confirmed) {
          return sendJson(response, 200, {
            success: false,
            status: 'not_transmitted',
            model: '65',
            environment: built.environment,
            error: 'Emissão de produção não confirmada no aplicativo desktop; nenhuma nota foi transmitida.',
            numberMayHaveBeenConsumed: false,
          })
        }
      }
      const result = await fiscal.emitNfce({
        nfce: built.nfce,
        documentId,
        environment: built.environment,
        productionConfirmed: body.configuration?.productionConfirmed,
        uf: built.uf,
        cscId: csc.cscId,
        csc: csc.csc,
        certificadoBase64: localCertificate.certificateBase64,
        certificadoSenha: localCertificate.password,
        cnpj: built.cnpj,
        displayItems: reservation.sale_snapshot?.items || body.items,
        deps: {
          onSignedXml: async ({ signedXml, accessKey, qrCode }) => {
            await reservationClient.attachSignedXml({ documentId, accessKey, signedXml, qrCode })
            response.fiscalSignedXmlAttached = true
          },
        },
      })
      if (!result.success) {
        const safeResult = coerceNotTransmittedAfterSignedXml(result, response.fiscalSignedXmlAttached)
        return sendJson(
          response,
          safeResult.status === 'rejected' || safeResult.status === 'denied' ? 422 : 502,
          safeResult,
        )
      }
      try {
        result.localDocuments = await deps.storeAuthorizedFiscalDocuments(result, 'nfce')
      } catch (storageError) {
        result.localStorageError = storageError instanceof Error
          ? storageError.message
          : 'Não foi possível salvar os documentos fiscais localmente.'
      }
      return sendJson(response, 200, result)
    } catch (error) {
      logger.error('[Fiscal NFC-e emission]', error instanceof Error ? error.message : 'Falha inesperada.')
      const attached = Boolean(response.fiscalSignedXmlAttached)
      return sendJson(response, error.statusCode || 400, {
        success: false,
        status: attached ? 'transmission_error' : 'not_transmitted',
        model: '65',
        error: (error instanceof Error ? error.message : 'Falha ao transmitir NFC-e para a SEFAZ.') +
          (attached ? ' O XML assinado já está vinculado: consulte a situação pela chave; não retransmita.' : ''),
        numberMayHaveBeenConsumed: attached,
      })
    }
  }
  if (request.method === 'POST' && url.pathname === '/fiscal/nfce/consult') {
    try {
      const body = await readJson(request)
      const documentId = String(body.documentId || '')
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(documentId)) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_request',
          model: '65',
          error: 'Documento NFC-e reservado inválido.',
        })
      }
      if (!acquireFiscalDocumentLock(documentId, response)) {
        return fiscalDocumentBusy(response, '65')
      }
      const accessKey = String(body.accessKey || '')
      if (!/^\d{44}$/.test(accessKey) || accessKey.slice(20, 22) !== '65' ||
          typeof body.signedXml !== 'string' || !body.signedXml) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_request',
          model: '65',
          error: 'Informe a chave de acesso modelo 65 e o XML assinado da NFC-e reservada.',
        })
      }
      const localCertificate = await deps.loadLocalNfeCertificate()
      if (!localCertificate) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          model: '65',
          error: 'Configure o certificado A1 criptografado neste aplicativo antes de consultar.',
        })
      }
      if (localCertificate.cnpj !== accessKey.slice(6, 20)) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          model: '65',
          error: 'O certificado A1 local não corresponde ao CNPJ da chave informada.',
        })
      }
      const { reservation } = await validateFiscalReservation(body, {
        documentId,
        documentType: 'nfce',
        environment: body.environment === 'producao' ? 'producao' : 'homologacao',
        series: Number(accessKey.slice(22, 25)),
        number: Number(accessKey.slice(25, 34)),
        cnpj: accessKey.slice(6, 20),
        accessKey,
      })
      const csc = await deps.loadLocalNfceCsc(
        body.environment === 'producao' ? 'producao' : 'homologacao',
      )
      const result = await fiscal.consultNfce({
        accessKey,
        signedXml: body.signedXml,
        documentId,
        environment: body.environment,
        productionConfirmed: body.productionConfirmed,
        uf: body.uf,
        cscId: csc?.cscId,
        csc: csc?.csc,
        certificadoBase64: localCertificate.certificateBase64,
        certificadoSenha: localCertificate.password,
        displayItems: reservation.sale_snapshot?.items,
      })
      if (result.success) {
        try {
          result.localDocuments = await deps.storeAuthorizedFiscalDocuments(result, 'nfce')
        } catch (storageError) {
          result.localStorageError = storageError instanceof Error
            ? storageError.message
            : 'Não foi possível salvar os documentos fiscais localmente.'
        }
      }
      return sendJson(response, 200, result)
    } catch (error) {
      logger.error('[Fiscal NFC-e consultation]', error instanceof Error ? error.message : 'Falha inesperada.')
      return sendJson(response, 502, {
        success: false,
        status: 'consultation_failed',
        model: '65',
        error: error instanceof Error ? error.message : 'Falha ao consultar a situação da NFC-e.',
      })
    }
  }
  if ((request.method === 'GET' || request.method === 'POST') &&
      url.pathname === '/fiscal/nfce/csc/status') {
    try {
      const body = request.method === 'POST' ? await readJson(request) : {}
      const environment = body.environment === 'homologacao' ? 'homologacao' : 'producao'
      const csc = await deps.loadLocalNfceCsc(environment)
      return sendJson(response, 200, {
        configured: Boolean(csc),
        cscId: csc?.cscId || null,
        environment,
        sharedLegacy: Boolean(csc?.sharedLegacy),
      })
    } catch (error) {
      return sendJson(response, 500, {
        configured: false,
        error: error instanceof Error ? error.message : 'Falha ao consultar o CSC local.',
      })
    }
  }
  if (request.method === 'POST' && url.pathname === '/fiscal/nfce/csc/configure') {
    try {
      const body = await readJson(request)
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return sendJson(response, 400, { success: false, error: 'Dados do CSC inválidos.' })
      }
      if (!['homologacao', 'producao'].includes(body.environment)) {
        return sendJson(response, 400, {
          success: false,
          error: 'Informe o ambiente do CSC: homologacao ou producao. O CSC é diferente em cada ambiente.',
        })
      }
      if (!await confirmSensitiveAction('csc-configure',
        `Salvar/trocar o CSC da NFC-e de ${body.environment} neste computador?`)) {
        return sensitiveActionCancelled(response, 'Salvar o CSC')
      }
      const result = await deps.saveLocalNfceCsc({
        cscId: body.cscId,
        csc: body.csc,
        environment: body.environment,
      })
      return sendJson(response, 200, { success: true, configured: true, ...result })
    } catch (error) {
      return sendJson(response, 400, {
        success: false,
        error: error instanceof Error ? error.message : 'Não foi possível salvar o CSC localmente.',
      })
    }
  }
  if (request.method === 'POST' && url.pathname === '/fiscal/nfce/csc/clear') {
    try {
      const body = await readJson(request)
      if (!['homologacao', 'producao'].includes(body.environment)) {
        return sendJson(response, 400, {
          success: false,
          error: 'Informe o ambiente do CSC que será removido: homologacao ou producao.',
        })
      }
      if (!await confirmSensitiveAction('csc-clear',
        `Remover o CSC da NFC-e de ${body.environment} deste computador?`)) {
        return sensitiveActionCancelled(response, 'Remoção do CSC')
      }
      await deps.clearLocalNfceCsc(body.environment)
      return sendJson(response, 200, {
        success: true, configured: false, environment: body.environment,
      })
    } catch (error) {
      return sendJson(response, 500, {
        success: false,
        error: error instanceof Error ? error.message : 'Não foi possível remover o CSC local.',
      })
    }
  }
  if (url.pathname.startsWith('/fiscal/nfce/')) {
    return sendJson(response, 404, {
      success: false,
      status: 'not_found',
      model: '65',
      error: 'Endpoint NFC-e não encontrado.',
    })
  }
  return sendJson(response, 404, { error: 'Endpoint não encontrado' })
  })
  return server
}

// Sobe o bridge tentando as portas em ordem (8847 -> 8848 -> 8849 no app).
// Conflito de porta tenta a próxima em 100 ms; qualquer outro erro (ou todas
// ocupadas) agenda nova tentativa completa em 5 s, como o main.cjs fazia.
function startBridgeWithFallback({ ports, host = '127.0.0.1', createServer, state, logger = console, isQuitting = () => false }) {
  let server = null
  let reconnectTimer = null
  let stopped = false

  function start(portIndex = 0) {
    if (server || stopped) return
    const candidate = createServer()
    server = candidate
    candidate.on('error', error => {
      logger.error('[Local Bridge]', error)
      if (server === candidate) server = null
      if (stopped || isQuitting() || reconnectTimer) return
      const portConflict = error.code === 'EADDRINUSE'
      const nextPortIndex = portConflict && portIndex < ports.length - 1
        ? portIndex + 1
        : 0
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        start(nextPortIndex)
      }, portConflict && nextPortIndex !== 0 ? 100 : 5000)
      if (reconnectTimer.unref) reconnectTimer.unref()
    })
    candidate.listen(ports[portIndex], host, () => {
      state.activeBridgePort = ports[portIndex]
      logger.log(`Local Bridge iniciado em http://${host}:${state.activeBridgePort}`)
    })
  }

  function stop() {
    stopped = true
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    if (server) {
      server.close()
      server = null
    }
  }

  function restart() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    const currentServer = server
    stopped = false
    if (!currentServer) {
      start()
      return
    }
    server = null
    try {
      currentServer.close(error => {
        if (error) logger.error('[Local Bridge] Falha ao fechar antes do reinício:', error)
        start()
      })
    } catch (error) {
      logger.error('[Local Bridge] Falha ao reiniciar:', error)
      start()
    }
  }

  return {
    start,
    stop,
    restart,
    get server() { return server },
    get port() { return state.activeBridgePort },
  }
}

module.exports = { createBridgeServer, startBridgeWithFallback, readJson, sendJson, isAllowedHost, isValidBridgeToken }
