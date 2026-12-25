// Imagens de produtos no PDV (Fase 2): placeholder bonito sem foto,
// validação do upload e caminho no bucket. A foto fica no bucket
// product-images (leitura pública, escrita só da loja) e a URL em
// products.image_url — a mesma que vai na planilha CSV.

export const PRODUCT_IMAGE_BUCKET = 'product-images'
export const PRODUCT_IMAGE_MAX_BYTES = 2 * 1024 * 1024
export const PRODUCT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

/** Iniciais para o placeholder: "Arroz branco 5kg" -> "AB". */
export function productInitials(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(word => /[A-Za-z]/.test(word))
  if (words.length === 0) return '?'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[1][0]).toUpperCase()
}

const PLACEHOLDER_COLORS = [
  '#e8f6ef', '#fdf3e3', '#e9f0fb', '#fbe9f0', '#eef7e8',
  '#f3eafd', '#e6f7f7', '#fdf0e6', '#eef0e6', '#fdecec',
]
const PLACEHOLDER_TEXT_COLORS = [
  '#087c52', '#9a6a14', '#2b5ea7', '#a72b5e', '#4a7c14',
  '#6a3aa7', '#147c7c', '#a75a14', '#5e6a14', '#a72b2b',
]

/** Cor estável do placeholder a partir da categoria (ou do nome). */
export function productPlaceholderColors(seed: string): { background: string; color: string } {
  let hash = 0
  for (const char of seed || 'produto') hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  const index = hash % PLACEHOLDER_COLORS.length
  return { background: PLACEHOLDER_COLORS[index], color: PLACEHOLDER_TEXT_COLORS[index] }
}

export function validateProductImageFile(file: { type: string; size: number }): string | null {
  if (!PRODUCT_IMAGE_TYPES.includes(file.type)) {
    return 'Envie uma imagem JPG, PNG, WebP ou GIF.'
  }
  if (file.size > PRODUCT_IMAGE_MAX_BYTES) {
    return 'Imagem maior que 2 MB. Reduza a foto e tente de novo.'
  }
  if (file.size === 0) return 'Arquivo de imagem vazio.'
  return null
}

const EXTENSION_BY_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

/** Caminho no bucket: pasta da loja (RLS) + produto. Trocar sobrescreve. */
export function productImagePath(storeId: string, productId: string, mimeType: string): string {
  return `${storeId}/${productId}.${EXTENSION_BY_TYPE[mimeType] || 'jpg'}`
}

/** Extrai o caminho do bucket de uma URL pública, para remover o arquivo. */
export function productImagePathFromUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const marker = `/object/public/${PRODUCT_IMAGE_BUCKET}/`
  const index = url.indexOf(marker)
  if (index < 0) return null
  const path = url.slice(index + marker.length).split('?')[0]
  return path ? decodeURIComponent(path) : null
}
