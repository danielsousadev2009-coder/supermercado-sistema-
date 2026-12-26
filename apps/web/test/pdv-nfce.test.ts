import assert from 'node:assert/strict'
import test from 'node:test'
import { decidePdvNfce, pdvNfceFailureMessage } from '../src/pdv-nfce.ts'

const homolog = {
  nfce_enabled: true,
  nfce_environment: 'homologacao',
  nfce_authorization_mode: 'homologacao',
}

test('PDV emite automaticamente em homologação habilitada', () => {
  assert.deepEqual(
    decidePdvNfce({ optOut: false, role: 'owner', config: homolog }),
    { action: 'emit', environment: 'homologacao', production: false },
  )
})

test('PDV emite em produção só com habilitação de produção', () => {
  assert.deepEqual(
    decidePdvNfce({
      optOut: false, role: 'owner',
      config: { nfce_enabled: true, nfce_environment: 'producao', nfce_authorization_mode: 'producao' },
    }),
    { action: 'emit', environment: 'producao', production: true },
  )
  const mismatched = decidePdvNfce({
    optOut: false, role: 'owner',
    config: { nfce_enabled: true, nfce_environment: 'producao', nfce_authorization_mode: 'homologacao' },
  })
  assert.equal(mismatched.action, 'skip')
})

test('opção de não emitir, sem habilitação e não-proprietário não transmitem', () => {
  for (const decision of [
    decidePdvNfce({ optOut: true, role: 'owner', config: homolog }),
    decidePdvNfce({ optOut: false, role: 'owner', config: null }),
    decidePdvNfce({ optOut: false, role: 'cashier', config: homolog }),
  ]) {
    assert.equal(decision.action, 'skip')
    if (decision.action === 'skip') assert.match(decision.reason, /não é nota fiscal/)
  }
})

test('falha deixa claro que a venda ficou guardada e o papel não é nota', () => {
  const message = pdvNfceFailureMessage('SEFAZ rejeitou (cStat 999).')
  assert.match(message, /Venda registrada/)
  assert.match(message, /não é nota fiscal/)
})
