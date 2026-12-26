// C9 (Fase 1): validacao da cadeia ICP-Brasil da atestacao fiscal.
//
// A atestacao v3 carrega os certificados intermediarios/raiz do PFX. Aqui a
// cadeia e reconstruida a partir do certificado folha (o do XML assinado):
// cada emissor precisa ter assinado o filho, ser CA, estar valido, e a raiz
// autoassinada precisa ter fingerprint SHA-256 na allowlist da AC Raiz
// Brasileira. Sem isso, um certificado autoassinado com "ICP-Brasil" no
// emissor e CN terminando no CNPJ passava na verificacao antiga.
//
// Fingerprints conferidos em 25/12/2026 contra listagens publicas da AC
// Raiz Brasileira (v10 e v5); reconfirmar no ITI antes da primeira emissao
// de producao e ao trocar de certificado.
// Revogacao (CRL/OCSP) nao e consultada aqui: documento autorizado continua
// 'not_reconciled' ate consulta direta a SEFAZ/DF-e confirmar a autorizacao.

export const ICP_BRASIL_ROOT_FINGERPRINTS_SHA256: string[] = [
  // AC Raiz Brasileira v10
  '6E0BFF069A26994C15DE2C4888CC54AF84882E5495B7FBF66BE9CCFFEC7489F6',
  // AC Raiz Brasileira v5
  'CAA53FC6091C6951887C976E378F6EF89AA6377C55D97B6475422B71ED7E9B17',
]


// Intermediarias publicas da cadeia RFB e-CNPJ (AC CONSULTI RFB ->
// AC Secretaria da Receita Federal do Brasil v4 -> AC Raiz Brasileira v5),
// baixadas do repositorio publico da AC em 25/12/2026. PFX A1 frequentemente
// traz so o certificado folha (+ raizes anexadas pelo aplicativo): sem as
// intermediarias a atestacao falhava DEPOIS da autorizacao na SEFAZ
// (rejeicao real 25/12/2026, documentos homologacao numeros 1 e 2 presos em
// "transmitting"). Sao apenas pool nao confiavel: cada assinatura e
// verificada e a confianca continua ancorada no fingerprint da AC Raiz.
export const EMBEDDED_INTERMEDIATE_CERTIFICATES_BASE64: string[] = [
  // AC CONSULTI RFB
  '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',
  // AC Secretaria da Receita Federal do Brasil v4
  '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',
]

type ForgeLike = {
  util: { decode64: (value: string) => string }
  asn1: { fromDer: (der: string) => unknown; toDer: (asn1: unknown) => { getBytes: () => string } }
  pki: {
    certificateFromAsn1: (asn1: unknown) => ForgeCertificate
    certificateToAsn1: (cert: ForgeCertificate) => unknown
  }
  md: { sha256: { create: () => { update: (data: string) => void; digest: () => { toHex: () => string } } } }
}

type ForgeCertificate = {
  subject: { attributes: Array<{ type?: string; shortName?: string; value: unknown }> }
  issuer: { attributes: Array<{ type?: string; shortName?: string; value: unknown }> }
  validity: { notBefore: Date; notAfter: Date }
  verify: (child: ForgeCertificate) => boolean
  getExtension: (name: string) => Record<string, unknown> | null
}

function nameKey(name: ForgeCertificate['subject']): string {
  return name.attributes
    .map(attribute => `${attribute.type ?? attribute.shortName ?? ''}=${String(attribute.value)}`)
    .sort()
    .join('|')
}

function fingerprintSha256(forge: ForgeLike, cert: ForgeCertificate): string {
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes()
  const digest = forge.md.sha256.create()
  digest.update(der)
  return digest.digest().toHex().toUpperCase()
}

// `now` e a data de referencia (autorizacao/emissao do documento), nao o relogio de hoje.
function assertValidAt(cert: ForgeCertificate, now: Date, label: string) {
  if (now < cert.validity.notBefore || now > cert.validity.notAfter) {
    throw new Error(`Certificado ${label} da cadeia ICP-Brasil fora da validade.`)
  }
}

export function verifyCertificateChain(
  forge: ForgeLike,
  leaf: ForgeCertificate,
  chainBase64: string[],
  options: { now?: Date; trustedRootFingerprints?: string[] } = {},
): { rootFingerprint: string; chainLength: number } {
  const now = options.now ?? new Date()
  const trusted = (options.trustedRootFingerprints ?? ICP_BRASIL_ROOT_FINGERPRINTS_SHA256)
    .map(value => value.toUpperCase())
  if (!Array.isArray(chainBase64) || chainBase64.length === 0 || chainBase64.length > 8) {
    throw new Error('Atestação sem a cadeia de certificados ICP-Brasil.')
  }
  const poolSource = [...chainBase64, ...EMBEDDED_INTERMEDIATE_CERTIFICATES_BASE64.filter(cert => !chainBase64.includes(cert))]
  const pool = poolSource.map((base64, index) => {
    if (typeof base64 !== 'string' || base64.length > 20000 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(base64.replace(/\s/g, ''))) {
      throw new Error(`Certificado ${index + 1} da cadeia ICP-Brasil inválido.`)
    }
    try {
      return forge.pki.certificateFromAsn1(
        forge.asn1.fromDer(forge.util.decode64(base64.replace(/\s/g, ''))),
      )
    } catch {
      throw new Error(`Certificado ${index + 1} da cadeia ICP-Brasil ilegível.`)
    }
  })

  assertValidAt(leaf, now, 'do emitente')
  const keyUsage = leaf.getExtension('keyUsage')
  if (keyUsage && keyUsage.digitalSignature !== true) {
    throw new Error('Certificado do emitente sem uso de assinatura digital.')
  }

  let current = leaf
  const seen = new Set<string>()
  for (let depth = 0; depth <= pool.length; depth += 1) {
    const issuerKey = nameKey(current.issuer)
    const issuer = pool.find(candidate => nameKey(candidate.subject) === issuerKey)
    if (!issuer) {
      throw new Error('Cadeia ICP-Brasil incompleta: emissor não encontrado.')
    }
    const issuerId = fingerprintSha256(forge, issuer)
    if (seen.has(issuerId)) throw new Error('Cadeia ICP-Brasil com ciclo de emissores.')
    seen.add(issuerId)
    assertValidAt(issuer, now, 'emissor')
    const basicConstraints = issuer.getExtension('basicConstraints')
    if (!basicConstraints || basicConstraints.cA !== true) {
      throw new Error('Emissor da cadeia ICP-Brasil não é autoridade certificadora.')
    }
    let signatureValid = false
    try {
      signatureValid = issuer.verify(current)
    } catch {
      signatureValid = false
    }
    if (!signatureValid) {
      throw new Error('Assinatura de certificado da cadeia ICP-Brasil não confere.')
    }
    const selfSigned = nameKey(issuer.subject) === nameKey(issuer.issuer)
    if (selfSigned) {
      if (!trusted.includes(issuerId)) {
        throw new Error('Raiz da cadeia não é a AC Raiz Brasileira conhecida.')
      }
      return { rootFingerprint: issuerId, chainLength: depth + 1 }
    }
    current = issuer
  }
  throw new Error('Cadeia ICP-Brasil não termina em raiz autoassinada.')
}
