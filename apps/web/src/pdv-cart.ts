// Lógica pura do carrinho do PDV: adicionar produto nunca é um clique mudo.
// Toda tentativa retorna ou o carrinho atualizado com confirmação visível,
// ou o motivo exato de não poder adicionar.

export type PdvCartProduct = {
  id: string
  name: string
  sale_price: number | string
  stock: number | string
  is_weighed: boolean
}

export type PdvCartItem<T extends PdvCartProduct = PdvCartProduct> = T & {
  quantity: number
}

export type AddProductResult<T extends PdvCartProduct> =
  | { ok: true; cart: PdvCartItem<T>[]; quantityInCart: number; message: string }
  | { ok: false; cart: PdvCartItem<T>[]; reason: string }

function formatQuantity(quantity: number, weighed: boolean): string {
  return weighed
    ? `${quantity.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg`
    : quantity.toLocaleString('pt-BR')
}

export function addProductToCart<T extends PdvCartProduct>(
  cart: PdvCartItem<T>[],
  product: T,
  weightKg?: number,
): AddProductResult<T> {
  const price = Number(product.sale_price)
  if (!Number.isFinite(price) || price <= 0) {
    return {
      ok: false,
      cart,
      reason: `"${product.name}" está sem preço de venda. Corrija o preço em Produtos para poder vender.`,
    }
  }
  const stock = Number(product.stock)
  if (!Number.isFinite(stock) || stock <= 0) {
    return {
      ok: false,
      cart,
      reason: `"${product.name}" está sem estoque. Informe o estoque em Produtos para poder vender.`,
    }
  }
  let amount = 1
  if (product.is_weighed) {
    if (weightKg === undefined || !Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 200) {
      return {
        ok: false,
        cart,
        reason: `Informe o peso de "${product.name}" em quilogramas (maior que zero, até 200 kg).`,
      }
    }
    if (Math.abs(weightKg * 1000 - Math.round(weightKg * 1000)) > 1e-9) {
      return {
        ok: false,
        cart,
        reason: `Peso de "${product.name}" com mais de 3 casas decimais; informe em kg com até 3 casas (ex.: 0,850).`,
      }
    }
    amount = weightKg
  }
  const existing = cart.find(item => item.id === product.id)
  const nextQuantity = (existing?.quantity || 0) + amount
  if (nextQuantity > stock) {
    return {
      ok: false,
      cart,
      reason: `Estoque insuficiente de "${product.name}": há ${formatQuantity(stock, product.is_weighed)} e a venda já tem ${formatQuantity(existing?.quantity || 0, product.is_weighed)}.`,
    }
  }
  const nextCart = existing
    ? cart.map(item => item.id === product.id ? { ...item, quantity: nextQuantity } : item)
    : [...cart, { ...product, quantity: amount }]
  return {
    ok: true,
    cart: nextCart,
    quantityInCart: nextQuantity,
    message: `"${product.name}" adicionado à venda. Quantidade: ${formatQuantity(nextQuantity, product.is_weighed)}.`,
  }
}

export function findScannedProduct<T extends { barcode: string | null }>(
  products: T[],
  value: string,
): T | undefined {
  const code = value.trim()
  if (!code) return undefined
  return products.find(product => Boolean(product.barcode) && product.barcode === code)
}

export function parseCartQuantity(raw: string, weighed: boolean): number | null {
  const text = raw.trim().replace(/\s/g, '')
  if (!text) return null
  // Unidade: "1.500" e milhar; pesavel: "1.500" e 1,500 kg (ponto decimal
  // da balanca). Virgula sempre e decimal nos dois casos.
  const value = text.includes(',')
    ? Number(text.replaceAll('.', '').replace(',', '.'))
    : !weighed && /^\d{1,3}(\.\d{3})+$/.test(text)
      ? Number(text.replaceAll('.', ''))
      : Number(text)
  if (!Number.isFinite(value) || value < 0) return null
  if (weighed) {
    // Peso com mais de 3 casas nao existe na balanca nem no banco.
    return Math.abs(value * 1000 - Math.round(value * 1000)) > 1e-9 ? null : value
  }
  // Unidade fracionada e recusada, nunca arredondada em silencio:
  // digitar 1,5 num produto de unidade nao vira 2 na venda.
  return Number.isInteger(value) ? value : null
}

// Busca sem acento/caixa: "acucar" encontra "Açúcar", "cafe" acha "Café".
export function normalizeForSearch(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}
