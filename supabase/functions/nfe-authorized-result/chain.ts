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
  const pool = chainBase64.map((base64, index) => {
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
