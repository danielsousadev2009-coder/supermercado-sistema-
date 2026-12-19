'use strict'

const form = document.getElementById('certificate-password-form')
const passwordInput = document.getElementById('password')
const status = document.getElementById('status')
const cancelButton = document.getElementById('cancel')

window.nfeCertificateSetup.onResult(result => {
  if (result.success) {
    passwordInput.value = ''
    return
  }
  status.textContent = result.error || 'Não foi possível validar o certificado.'
  passwordInput.focus()
})

form.addEventListener('submit', event => {
  event.preventDefault()
  status.textContent = 'Validando certificado localmente...'
  window.nfeCertificateSetup.submit(passwordInput.value)
  passwordInput.value = ''
})

cancelButton.addEventListener('click', () => window.nfeCertificateSetup.cancel())
