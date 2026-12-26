// Fila serial de emissões NFC-e do PDV (varredura 26/12/2026, bug 1).
//
// Antes, um booleano `emittingLastNfce` fazia a 2ª venda finalizada durante
// a emissão da 1ª pular a NFC-e em silêncio, e o resultado da 1ª podia
// marcar "authorized" na venda errada. Agora cada venda entra numa fila por
// saleId: emissões rodam uma de cada vez, nenhuma é perdida, repetir o
// pedido da mesma venda devolve a mesma promessa (não duplica), e o estado
// da tela só muda se o resultado for da venda que está em destaque.

export type SaleEmissionQueue = {
  enqueue: (saleId: string, task: () => Promise<void>) => Promise<void>
  isQueuedOrRunning: (saleId: string) => boolean
  pendingCount: () => number
}

export function createSaleEmissionQueue(
  onChange?: (pendingSaleIds: string[]) => void,
): SaleEmissionQueue {
  const pending = new Map<string, Promise<void>>()
  let tail: Promise<void> = Promise.resolve()

  function notify() {
    onChange?.([...pending.keys()])
  }

  return {
    enqueue(saleId, task) {
      const existing = pending.get(saleId)
      if (existing) return existing
      const run = tail.then(task, task)
      // A fila nunca trava por causa de uma emissão que falhou: a próxima
      // venda sempre tem a vez dela.
      tail = run.then(
        () => undefined,
        () => undefined,
      )
      pending.set(saleId, run)
      notify()
      void run.then(
        () => { pending.delete(saleId); notify() },
        () => { pending.delete(saleId); notify() },
      )
      return run
    },
    isQueuedOrRunning(saleId) {
      return pending.has(saleId)
    },
    pendingCount() {
      return pending.size
    },
  }
}

// Bug 4: o botão "Emitir NFC-e da última venda" precisa emitir já no 1º
// clique, mesmo com a opção "emitir ao finalizar" desmarcada. O clique
// explícito (forceEmit) vence a opção; sem ele vale a opção da tela,
// capturada no momento em que a venda finalizou (não a do fim da fila).
export function resolveEmitOptOut(input: {
  forceEmit?: boolean
  emitOnFinalize: boolean
}): boolean {
  if (input.forceEmit) return false
  return !input.emitOnFinalize
}

// O resultado de uma emissão só pode mudar o estado/mensagem de destaque
// se for da venda atualmente em destaque no PDV.
export function shouldApplyNfceResult(
  currentLastSaleId: string,
  resultSaleId: string,
): boolean {
  return Boolean(resultSaleId) && currentLastSaleId === resultSaleId
}
