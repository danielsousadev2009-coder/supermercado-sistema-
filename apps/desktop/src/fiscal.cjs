const forge = require('node-forge')
const {
  validateCertificate,
  createFiscalProvider,
} = require('@adatechnology/fiscal-provider')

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

module.exports = {
  validateCertificateMetadata,
  buildNfceXmlPlaceholder,
  validateCertificate,
  createFiscalProvider,
}
