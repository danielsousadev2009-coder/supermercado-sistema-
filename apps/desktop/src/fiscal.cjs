const forge = require('node-forge')
const https = require('node:https')
const {
  validateCertificate,
  createFiscalProvider,
  NfeDistribuicaoProvider,
  isCnpjValid,
} = require('@adatechnology/fiscal-provider')

const NFE_DISTRIBUTION_ENDPOINTS = {
  homologacao: 'https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
  producao: 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
}

function postMutualTlsSoap(endpoint, certificate, soapBody) {
  return new Promise((resolve, reject) => {
    const request = https.request(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/soap+xml; charset=utf-8',
        SOAPAction: '"http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse"',
      },
      cert: certificate.certificatePem,
      key: certificate.privateKeyPem,
    }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`SEFAZ NFeDistribuicaoDFe retornou HTTP ${response.statusCode}.`))
          return
        }
        resolve(Buffer.concat(chunks).toString('utf8'))
      })
    })
    request.setTimeout(30_000, () => request.destroy(new Error('Timeout ao consultar a distribuição DF-e da SEFAZ.')))
    request.on('error', reject)
    request.end(soapBody, 'utf8')
  })
}

function createNfeDistributionProvider() {
  const provider = new NfeDistribuicaoProvider()
  if (typeof provider.fetchSefaz !== 'function') {
    throw new Error('A versão instalada do provedor não oferece o transporte DF-e esperado.')
  }

  provider.fetchSefaz = (config, certificate, soapBody) => {
    const endpoint = NFE_DISTRIBUTION_ENDPOINTS[config.environment]
    if (!endpoint) throw new Error('Ambiente inválido para consulta DF-e.')
    return postMutualTlsSoap(endpoint, certificate, soapBody)
  }
  return provider
}

function validateCertificateMetadata(certificateBuffer) {
  try {
    const binary = certificateBuffer.toString('binary')
    const asn1 = forge.asn1.fromDer(binary)
    forge.pki.certificateFromAsn1(asn1)
    return {
      valid: false,
      reason: 'Arquivo P12/PFX não deve ser convertido como DER puro',
    }
  } catch (error) {
    return {
      valid: false,
      reason: 'Validação completa exige senha e biblioteca P12',
      details: error.message,
    }
  }
}

function buildNfceXmlPlaceholder(sale) {
  if (!sale || !Array.isArray(sale.items)) {
    throw new Error('Venda inválida')
  }
  return {
    status: 'pending',
    xml: null,
    reason: 'XML não autorizado: certificado, CSC e homologação obrigatórios',
  }
}

function validateNfeConnectionRequest(body) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const required = [
    'certificadoBase64',
    'certificadoSenha',
    'razaoSocial',
    'uf',
    'municipio',
    'codigoMunicipio',
    'cep',
    'logradouro',
    'numero',
    'bairro',
    'crt',
  ]
  const missing = required.filter(field => !input[field])
  if (missing.length) {
    return {
      valid: false,
      error: 'Informe os dados do emitente e o certificado A1 para testar a conexão.',
      missing,
    }
  }

  const cnpj = String(input.cnpj || '').replace(/\D/g, '')
  const serie = String(input.serie || '')
  const numeroNf = Number(input.numeroNf)
  const cep = String(input.cep).replace(/\D/g, '')
  if (input.environment !== 'homologacao') {
    return { valid: false, error: 'O teste de conexão NF-e está restrito à homologação.' }
  }
  if (input.uf !== 'MA') {
    return { valid: false, error: 'A conexão NF-e está configurada somente para emitentes do Maranhão (MA).' }
  }
  if (!isCnpjValid(cnpj) || !/^[1-3]$/.test(String(input.crt)) ||
      !/^\d{1,3}$/.test(serie) || Number(serie) < 1 ||
      !Number.isSafeInteger(numeroNf) || numeroNf < 1 ||
      !/^\d{7}$/.test(String(input.codigoMunicipio)) ||
      !/^\d{8}$/.test(cep) || !/^[A-Z]{2}$/.test(String(input.uf))) {
    return { valid: false, error: 'CNPJ, CRT, UF, código IBGE, CEP, série ou numeração inválidos.' }
  }

  return {
    valid: true,
    cnpj,
    crt: String(input.crt),
    serie,
    numeroNf,
  }
}

function validateNfeDistributionRequest(body) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const cnpj = String(input.cnpj || '').replace(/\D/g, '')
  const uf = String(input.uf || '').toUpperCase()
  const ultNSU = String(input.ultNSU ?? '000000000000000')
  if (input.environment !== 'homologacao') {
    return { valid: false, error: 'A sincronização DF-e está restrita à homologação nesta versão.' }
  }
  if (uf !== 'MA') {
    return { valid: false, error: 'A sincronização DF-e está configurada somente para emitentes do Maranhão (MA).' }
  }
  if (!isCnpjValid(cnpj) || !input.certificadoBase64 || !input.certificadoSenha) {
    return { valid: false, error: 'Informe CNPJ válido, certificado A1 e senha.' }
  }
  if (typeof input.certificadoBase64 !== 'string' || input.certificadoBase64.length > 3 * 1024 * 1024) {
    return { valid: false, error: 'O certificado enviado é inválido ou excede 2 MB.' }
  }
  if (!/^\d{1,15}$/.test(ultNSU)) {
    return { valid: false, error: 'O último NSU deve conter até 15 dígitos.' }
  }
  return {
    valid: true,
    cnpj,
    uf,
    environment: 'homologacao',
    ultNSU: ultNSU.padStart(15, '0'),
  }
}

module.exports = {
  validateCertificateMetadata,
  buildNfceXmlPlaceholder,
  validateNfeConnectionRequest,
  validateNfeDistributionRequest,
  createNfeDistributionProvider,
  validateCertificate,
  createFiscalProvider,
}
