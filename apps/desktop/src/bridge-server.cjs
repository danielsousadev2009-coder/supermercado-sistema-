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
    let body = ''
    request.on('data', chunk => {
      body += chunk
      if (body.length > 10 * 1024 * 1024) reject(new Error('Corpo muito grande'))
    })
    request.on('end', () => {
      if (!body) return resolve({})
      try { resolve(JSON.parse(body)) } catch (error) { reject(error) }
    })
    request.on('error', reject)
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

  function nfeConnectionFailureDiagnostic(errorCategory, sefazStatus = null, knownCertificateStatus = null) {
    const certificateStatus = knownCertificateStatus || (errorCategory === 'certificate'
      ? 'invalid'
      : ['network', 'tls', 'sefaz'].includes(errorCategory)
        ? 'valid'
        : 'not_checked')
    const tlsStatus = errorCategory === 'tls'
      ? 'failed'
      : errorCategory === 'sefaz'
        ? 'connected'
        : 'not_tested'
    const serviceStatus = errorCategory === 'sefaz' ? 'unavailable' : 'not_tested'
    return fiscal.buildNfeConnectionDiagnostic({
      certificateStatus,
      tlsStatus,
      serviceStatus,
      sefazStatus,
      errorCategory,
    })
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
      if (contextChecks.length > 12) {
        return sendJson(response, 400, { error: 'O contexto do diagnóstico contém verificações demais.' })
      }
      const startedAt = new Date().toISOString()
      const desktopChecks = await deps.runDesktopDiagnosticChecks(expectedCnpj)
      const report = deps.sanitizeReport({
        id: crypto.randomUUID(),
        startedAt,
        completedAt: new Date().toISOString(),
        platform: deps.appInfo.platform,
        platformVersion: deps.appInfo.osVersion(),
        electronVersion: deps.appInfo.electronVersion || 'unknown',
        environment: 'homologacao',
        productionEnabled: false,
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
      model: '55',
      environment: 'homologacao',
      productionEnabled: false,
      nfeStatusServiceTested: state.fiscalNfeConnectionStatus === 'status_service_responded',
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
  if (request.method === 'GET' && url.pathname === '/fiscal/status') {
    return sendJson(response, 200, {
      status: state.fiscalStatus,
      provider: '@brasil-fiscal/nfe',
      environment: 'homologacao',
      capabilities: {
        nfe: true,
        nfe_signature_diagnostic: true,
        nfe_status_service: state.fiscalNfeConnectionStatus === 'status_service_responded',
        nfe_emission: true,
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
  if (request.method === 'POST' && url.pathname === '/fiscal/nfe/certificate') {
    return sendJson(response, 410, {
      success: false,
      error: 'Envio de arquivo ou senha pelo frontend foi desativado. Use a seleção nativa do aplicativo desktop.',
    })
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
      await deps.clearLocalNfeCertificate()
      return sendJson(response, 200, { success: true, configured: false })
    } catch (error) {
      return sendJson(response, 500, {
        success: false,
        error: error instanceof Error ? error.message : 'Não foi possível remover o certificado local.',
      })
    }
  }
  if (request.method === 'POST' && url.pathname === '/fiscal/nfe/test-connection') {
    try {
      const body = await readJson(request)
      const requestValidation = fiscal.validateNfeConnectionRequest(body)
      if (!requestValidation.valid) {
        state.fiscalNfeConnectionStatus = 'blocked'
        return sendJson(response, 400, {
          success: false,
          status: 'blocked',
          error: requestValidation.error,
          diagnostic: nfeConnectionFailureDiagnostic('configuration'),
        })
      }
      const localCertificate = await deps.loadLocalNfeCertificate()
      if (!localCertificate) {
        state.fiscalNfeConnectionStatus = 'blocked'
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'Configure o certificado A1 criptografado neste aplicativo antes de testar.',
          diagnostic: fiscal.buildNfeConnectionDiagnostic({ certificateStatus: 'missing' }),
        })
      }
      const { cnpj } = requestValidation
      const certificate = fiscal.validateCertificate(localCertificate.certificateBase64, localCertificate.password)
      if (!certificate.valid || !certificate.hasCnpj || !certificate.hasClientAuth) {
        state.fiscalNfeConnectionStatus = 'blocked'
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'Informe um certificado A1 válido que contenha o CNPJ do emitente.',
          details: certificate.errors,
          diagnostic: fiscal.buildNfeConnectionDiagnostic({
            certificateStatus: 'invalid',
            errorCategory: 'certificate',
          }),
        })
      }
      const certificateCnpj = String(certificate.cnpj || '').replace(/\D/g, '')
      if (!/^\d{14}$/.test(certificateCnpj) || certificateCnpj !== cnpj) {
        state.fiscalNfeConnectionStatus = 'blocked'
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'O CNPJ do certificado não corresponde ao CNPJ do emitente.',
          diagnostic: fiscal.buildNfeConnectionDiagnostic({
            certificateStatus: 'invalid',
            errorCategory: 'certificate',
          }),
        })
      }
      let result
      try {
        result = await fiscal.testNfeHomologationConnection({
          certificadoBase64: localCertificate.certificateBase64,
          certificadoSenha: localCertificate.password,
        })
      } catch (error) {
        const errorCategory = fiscal.classifyNfeConnectionError(error)
        state.fiscalNfeConnectionStatus = 'blocked'
        return sendJson(response, 502, {
          success: false,
          status: 'connection_failed',
          error: error instanceof Error ? error.message : 'Falha ao consultar o serviço de status da SEFAZ.',
          errorCategory,
          emissionEnabled: false,
          diagnostic: nfeConnectionFailureDiagnostic(errorCategory, null, 'valid'),
        })
      }
      if (!result.success) {
        state.fiscalNfeConnectionStatus = 'blocked'
        return sendJson(response, 502, {
          success: false,
          status: 'connection_failed',
          error: result.message,
          sefazStatus: result.status,
          errorCategory: 'sefaz_status',
          emissionEnabled: false,
          diagnostic: fiscal.buildNfeConnectionDiagnostic({
            certificateStatus: 'valid',
            tlsStatus: 'connected',
            serviceStatus: 'unavailable',
            sefazStatus: String(result.status || ''),
            errorCategory: 'sefaz_status',
          }),
        })
      }
      state.fiscalNfeConnectionStatus = 'status_service_responded'
      return sendJson(response, 200, {
        success: true,
        status: 'status_service_responded',
        message: result.message,
        sefazStatus: result.status,
        environment: 'homologacao',
        emissionEnabled: false,
        credentialStatus: 'not_verified',
        diagnostic: fiscal.buildNfeConnectionDiagnostic({
          certificateStatus: 'valid',
          tlsStatus: 'connected',
          serviceStatus: 'available',
          sefazStatus: String(result.status),
        }),
      })
    } catch (error) {
      state.fiscalNfeConnectionStatus = 'blocked'
      logger.error('[Fiscal NF-e connection]', error)
      const errorCategory = fiscal.classifyNfeConnectionError(error)
      return sendJson(response, 502, {
        success: false,
        status: 'connection_failed',
        error: error instanceof Error ? error.message : 'Falha ao testar conexão NF-e.',
        errorCategory,
        emissionEnabled: false,
        diagnostic: nfeConnectionFailureDiagnostic(errorCategory),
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
      const result = await fiscal.manifestIncomingNfe({
        environment: requestValidation.environment,
        type: requestValidation.type,
        accessKey: requestValidation.accessKey,
        cnpj: requestValidation.cnpj,
        justification: requestValidation.justification,
        certificadoBase64: localCertificate.certificateBase64,
        certificadoSenha: localCertificate.password,
      })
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
  if (request.method === 'POST' && url.pathname === '/fiscal/nfe/signature-diagnostic') {
    let completedSteps = []
    try {
      const body = await readJson(request)
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          !body.configuration || typeof body.configuration !== 'object' ||
          Array.isArray(body.configuration)) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_diagnostic_request',
          error: 'O diagnóstico exige um objeto JSON com configuração.',
          transmitted: false,
          numberReserved: false,
          authorizationStateChanged: false,
        })
      }
      if (
        Object.hasOwn(body, 'documentId') ||
        Object.hasOwn(body, 'number') ||
        Object.hasOwn(body.configuration || {}, 'number') ||
        Object.hasOwn(body, 'certificateBase64') ||
        Object.hasOwn(body, 'certificatePassword') ||
        body.configuration?.environment !== 'homologacao'
      ) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_diagnostic_request',
          error: 'O diagnóstico exige homologação e não aceita documento reservado ou numeração fornecida.',
          transmitted: false,
          numberReserved: false,
          authorizationStateChanged: false,
        })
      }

      const diagnosticNumber = crypto.randomInt(1, 1_000_000_000)
      const diagnosticInput = {
        ...body,
        configuration: {
          ...body.configuration,
          environment: 'homologacao',
          number: diagnosticNumber,
        },
      }
      const built = fiscal.buildNfeHomologationPayload(diagnosticInput)
      if (!built.valid) {
        return sendJson(response, 400, {
          success: false,
          status: 'missing_tax_data',
          model: '55',
          missing: built.missing,
          error: 'Complete os campos fiscais indicados antes do diagnóstico local.',
          transmitted: false,
          numberReserved: false,
          authorizationStateChanged: false,
          steps: [{
            stage: 'Dados fiscais da venda',
            status: 'failed',
            message: built.missing.join(', '),
          }],
        })
      }
      const validation = fiscal.validateNfeHomologationRequest({
        environment: 'homologacao',
        crt: diagnosticInput.configuration.crt,
        nfe: built.nfe,
      })
      if (!validation.valid) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_nfe',
          model: '55',
          missing: validation.missing || [],
          error: validation.error,
          transmitted: false,
          numberReserved: false,
          authorizationStateChanged: false,
          steps: [{
            stage: 'Pré-validação NF-e 55',
            status: 'failed',
            message: validation.error,
          }],
        })
      }

      const localCertificate = await deps.loadLocalNfeCertificate()
      if (!localCertificate) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'Configure o certificado A1 criptografado neste aplicativo antes do diagnóstico.',
          transmitted: false,
          numberReserved: false,
          authorizationStateChanged: false,
          steps: [{
            stage: 'Certificado A1 local',
            status: 'failed',
            message: 'Nenhum certificado A1 está configurado neste computador.',
          }],
        })
      }
      if (localCertificate.cnpj !== built.cnpj) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'O certificado A1 local não corresponde ao CNPJ emitente.',
          transmitted: false,
          numberReserved: false,
          authorizationStateChanged: false,
          steps: [{
            stage: 'Certificado A1 local',
            status: 'failed',
            message: 'CNPJ do A1 diferente do CNPJ do emitente.',
          }],
        })
      }

      const result = await fiscal.createNfeSignatureDiagnostic({
        nfe: validation.nfe,
        expectedCnpj: built.cnpj,
        environment: 'homologacao',
        certificateBase64: localCertificate.certificateBase64,
        certificatePassword: localCertificate.password,
      })
      completedSteps = result.steps || []
      if (!result.success) {
        return sendJson(response, 422, {
          ...result,
          transmitted: false,
          numberReserved: false,
          authorizationStateChanged: false,
        })
      }

      const localArtifact = await deps.storeNfeSignatureDiagnostic(result)
      const { signedXml: _signedXml, certificateSha256: _certificateSha256, ...publicResult } = result
      return sendJson(response, 200, {
        ...publicResult,
        localArtifact,
        steps: [
          ...result.steps,
          {
            stage: 'Gravação e verificação local',
            status: 'passed',
            message: 'XML salvo localmente e relido com SHA-256 e assinatura válidos.',
          },
        ],
      })
    } catch (error) {
      logger.error(
        '[Fiscal NF-e signature diagnostic]',
        error instanceof Error ? error.message : 'Falha inesperada.',
      )
      return sendJson(response, 500, {
        success: false,
        status: 'diagnostic_failed',
        error: error instanceof Error ? error.message : 'Falha no diagnóstico local do XML NF-e.',
        transmitted: false,
        numberReserved: false,
        authorizationStateChanged: false,
        steps: [
          ...completedSteps,
          {
            stage: 'Gravação e verificação local',
            status: 'failed',
            message: error instanceof Error ? error.message : 'Falha no diagnóstico local do XML NF-e.',
          },
        ],
      })
    }
  }
  if (request.method === 'POST' && (
    url.pathname === '/fiscal/nfe/authorize' ||
    url.pathname === '/fiscal/nfe/emit'
  )) {
    try {
      const body = await readJson(request)
      const documentId = String(body.documentId || '')
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(documentId)) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_request',
          error: 'Reserve um documento NF-e antes de transmitir.',
        })
      }
      const built = fiscal.buildNfeHomologationPayload(body)
      if (!built.valid) {
        return sendJson(response, 400, {
          success: false,
          status: 'missing_tax_data',
          model: '55',
          missing: built.missing,
          error: 'Complete os campos fiscais indicados; nenhuma NF-e foi transmitida.',
        })
      }
      const validation = fiscal.validateNfeHomologationRequest({
        environment: 'homologacao',
        crt: body.configuration?.crt,
        nfe: built.nfe,
      })
      if (!validation.valid) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_nfe',
          model: '55',
          ...(validation.missing ? { missing: validation.missing } : {}),
          error: validation.error,
        })
      }
      const localCertificate = await deps.loadLocalNfeCertificate()
      if (!localCertificate) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'Configure o certificado A1 criptografado neste aplicativo antes de emitir.',
        })
      }
      if (localCertificate.cnpj !== built.cnpj) {
        return sendJson(response, 400, {
          success: false,
          status: 'invalid_certificate',
          error: 'O certificado A1 local não corresponde ao CNPJ emitente.',
        })
      }
      const { client: reservationClient } = await validateFiscalReservation(body, {
        documentId,
        documentType: 'nfe',
        environment: 'homologacao',
        series: built.nfe.identificacao.serie,
        number: built.nfe.identificacao.numero,
        cnpj: built.cnpj,
        crt: body.configuration?.crt,
        ...saleExpectations(body),
      })
      const result = await fiscal.emitNfeHomologation({
        nfe: built.nfe,
        documentId,
        certificadoBase64: localCertificate.certificateBase64,
        certificadoSenha: localCertificate.password,
        cnpj: built.cnpj,
        deps: {
          onSignedXml: ({ signedXml, accessKey, qrCode }) =>
            reservationClient.attachSignedXml({ documentId, accessKey, signedXml, qrCode }),
        },
      })
      if (!result.success) {
        return sendJson(response, result.status === 'rejected' ? 422 : 502, result)
      }
      try {
        result.localDocuments = await deps.storeAuthorizedNfeDocuments(result)
      } catch (storageError) {
        result.localStorageError = storageError instanceof Error
          ? storageError.message
          : 'Não foi possível salvar os documentos fiscais localmente.'
      }
      return sendJson(response, 200, result)
    } catch (error) {
      logger.error('[Fiscal NF-e emission]', error instanceof Error ? error.message : 'Falha inesperada.')
      return sendJson(response, error.statusCode || 400, {
        success: false,
        status: 'not_transmitted',
        model: '55',
        error: error instanceof Error ? error.message : 'Falha ao transmitir NF-e para a SEFAZ.',
        numberMayHaveBeenConsumed: false,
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
      const csc = await deps.loadLocalNfceCsc()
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
      const csc = await deps.loadLocalNfceCsc()
      if (!csc) {
        return sendJson(response, 400, {
          success: false,
          status: 'missing_csc',
          model: '65',
          error: 'Configure o CSC da NFC-e neste computador antes de emitir.',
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
        deps: {
          onSignedXml: ({ signedXml, accessKey, qrCode }) =>
            reservationClient.attachSignedXml({ documentId, accessKey, signedXml, qrCode }),
        },
      })
      if (!result.success) {
        return sendJson(
          response,
          result.status === 'rejected' || result.status === 'denied' ? 422 : 502,
          result,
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
      return sendJson(response, error.statusCode || 400, {
        success: false,
        status: 'not_transmitted',
        model: '65',
        error: error instanceof Error ? error.message : 'Falha ao transmitir NFC-e para a SEFAZ.',
        numberMayHaveBeenConsumed: false,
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
      await validateFiscalReservation(body, {
        documentId,
        documentType: 'nfce',
        environment: body.environment === 'producao' ? 'producao' : 'homologacao',
        series: Number(accessKey.slice(22, 25)),
        number: Number(accessKey.slice(25, 34)),
        cnpj: accessKey.slice(6, 20),
        accessKey,
      })
      const csc = await deps.loadLocalNfceCsc()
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
  if (request.method === 'GET' && url.pathname === '/fiscal/nfce/csc/status') {
    try {
      const csc = await deps.loadLocalNfceCsc()
      return sendJson(response, 200, {
        configured: Boolean(csc),
        cscId: csc?.cscId || null,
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
      const result = await deps.saveLocalNfceCsc({
        cscId: body.cscId,
        csc: body.csc,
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
      await deps.clearLocalNfceCsc()
      return sendJson(response, 200, { success: true, configured: false })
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
