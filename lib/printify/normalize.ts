import type { Product, ProductVariant } from '@/lib/products/types'

export interface PrintifyOptionValue {
  id: number
  title: string
  colors?: string[]
}

export interface PrintifyProductOption {
  name?: string
  type?: string
  values?: PrintifyOptionValue[]
}

export interface PrintifyProductVariant {
  id: number
  title: string
  price: number
  is_enabled?: boolean
  is_available?: boolean
  is_default?: boolean
  options?: number[]
}

export interface PrintifyProductImage {
  src?: string
  is_default?: boolean
  is_selected_for_publishing?: boolean
  variant_ids?: number[]
}

export interface PrintifyProduct {
  id: string
  title: string
  description?: string
  tags?: string[]
  options?: PrintifyProductOption[]
  variants: PrintifyProductVariant[]
  images?: PrintifyProductImage[]
  visible?: boolean
  is_economy_shipping_enabled?: boolean
  created_at?: string
}

interface OptionLookup {
  colorById: Map<number, { title: string; code: string; order: number }>
  sizeById: Map<number, { title: string; order: number }>
}

export function normalizePrintifyProduct(raw: PrintifyProduct): Product | null {
  if (!raw.id || typeof raw.title !== 'string' || !Array.isArray(raw.variants)) return null

  const publishedImages = (raw.images ?? []).filter(
    (image) =>
      typeof image.src === 'string' &&
      image.src.startsWith('https://') &&
      image.is_selected_for_publishing !== false,
  )
  const validImages = publishedImages.length > 0
    ? publishedImages
    : (raw.images ?? []).filter(
        (image) => typeof image.src === 'string' && image.src.startsWith('https://'),
      )

  const featuredImage =
    validImages.find((image) => image.is_default)?.src ||
    validImages[0]?.src ||
    '/placeholder.svg'

  const optionLookup = buildOptionLookup(raw.options)

  const mappedVariants = raw.variants
    .filter(isAvailableVariant)
    .map((variant) => {
      const { color, colorCode, colorOrder, size, sizeOrder } = resolveVariantOptions(
        variant,
        optionLookup,
      )
      const image = selectVariantImage(validImages, variant.id, featuredImage)
      return {
        colorOrder,
        sizeOrder,
        variant: {
          id: String(variant.id),
          title: variant.title,
          size,
          color,
          colorCode,
          price: variant.price / 100,
          currency: 'USD',
          image,
          available: true,
        } satisfies ProductVariant,
      }
    })

  if (mappedVariants.length === 0) return null

  mappedVariants.sort((a, b) => a.colorOrder - b.colorOrder || a.sizeOrder - b.sizeOrder)
  const variants = mappedVariants.map((entry) => entry.variant)

  const orderedSizes = [...new Map(
    [...mappedVariants]
      .sort((a, b) => a.sizeOrder - b.sizeOrder)
      .map((entry) => [entry.variant.size, true]),
  ).keys()]

  const orderedColors = [...new Map(
    mappedVariants.map((entry) => [entry.variant.color, entry.variant.colorCode]),
  ).entries()].map(([name, code]) => ({ name, code }))

  const prices = variants.map((variant) => variant.price)
  const titleSlug = slugify(raw.title)
  const category = inferCategory(raw.title, raw.tags ?? [])
  const gallery = [...new Set([featuredImage, ...validImages.map((img) => img.src as string)])]
  const createdAt =
    raw.created_at && !Number.isNaN(Date.parse(raw.created_at))
      ? new Date(raw.created_at).toISOString()
      : new Date(0).toISOString()

  return {
    id: raw.id,
    handle: `${titleSlug || 'product'}-${slugify(raw.id)}`,
    title: raw.title,
    description: cleanDescription(raw.description) || `${raw.title} from Masidy.`,
    category,
    tags: raw.tags ?? [],
    featuredImage,
    images: gallery,
    priceRange: {
      min: Math.min(...prices),
      max: Math.max(...prices),
      currency: 'USD',
    },
    options: {
      sizes: orderedSizes,
      colors: orderedColors,
    },
    variants,
    createdAt,
  }
}

function buildOptionLookup(options?: PrintifyProductOption[]): OptionLookup {
  const colorById = new Map<number, { title: string; code: string; order: number }>()
  const sizeById = new Map<number, { title: string; order: number }>()

  for (const option of options ?? []) {
    const values = option.values ?? []
    if (option.type === 'color') {
      values.forEach((value, index) => {
        const hex = value.colors?.find((candidate) => /^#[0-9a-f]{3,8}$/i.test(candidate))
        colorById.set(value.id, {
          title: value.title,
          code: hex ?? inferColorCode(value.title),
          order: index,
        })
      })
    } else if (option.type === 'size') {
      values.forEach((value, index) => {
        sizeById.set(value.id, {
          title: value.title,
          order: index,
        })
      })
    }
  }

  return { colorById, sizeById }
}

function resolveVariantOptions(
  variant: PrintifyProductVariant,
  lookup: OptionLookup,
): {
  color: string
  colorCode: string
  colorOrder: number
  size: string
  sizeOrder: number
} {
  let matchedColor: { title: string; code: string; order: number } | undefined
  let matchedSize: { title: string; order: number } | undefined

  for (const optionId of variant.options ?? []) {
    if (!matchedColor) matchedColor = lookup.colorById.get(optionId)
    if (!matchedSize) matchedSize = lookup.sizeById.get(optionId)
  }

  const parts = variant.title.split(/\s*\/\s*/)
  const fallbackColor = parts.length > 1 ? parts[0] || 'Default' : 'Default'
  const fallbackSize = parts.length > 1 ? parts.slice(1).join(' / ') : parts[0] || 'One Size'

  const color = matchedColor?.title ?? fallbackColor
  const size = matchedSize?.title ?? fallbackSize

  return {
    color,
    colorCode: matchedColor?.code ?? inferColorCode(color),
    colorOrder: matchedColor?.order ?? Number.MAX_SAFE_INTEGER,
    size,
    sizeOrder: matchedSize?.order ?? Number.MAX_SAFE_INTEGER,
  }
}

function selectVariantImage(
  images: PrintifyProductImage[],
  variantId: number,
  fallback: string,
): string {
  const defaultMatch = images.find(
    (candidate) => candidate.is_default && candidate.variant_ids?.includes(variantId),
  )?.src
  if (defaultMatch) return defaultMatch

  const anyMatch = images.find((candidate) => candidate.variant_ids?.includes(variantId))?.src
  return anyMatch ?? fallback
}

function cleanDescription(description?: string): string {
  if (!description) return ''
  return description
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function isAvailableVariant(variant: PrintifyProductVariant): boolean {
  return (
    Number.isSafeInteger(variant.id) &&
    variant.id > 0 &&
    Number.isSafeInteger(variant.price) &&
    variant.price > 0 &&
    variant.is_enabled !== false &&
    variant.is_available !== false
  )
}

function inferCategory(title: string, tags: string[]): string {
  const match = (text: string): string | null => {
    if (/(tee|t-shirt|shirt|hoodie|sweatshirt|crewneck|jacket|tank|long ?sleeve|joggers|shorts|dress)/.test(text)) {
      return 'apparel'
    }
    if (/(mug|tote|bag|cap|hat|beanie|bottle|sticker|pillow|towel|socks|phone|case|apron)/.test(text)) {
      return 'accessories'
    }
    if (/(poster|print|canvas|framed|wall art)/.test(text)) {
      return 'prints'
    }
    return null
  }

  return match(title.toLowerCase()) ?? match(tags.join(' ').toLowerCase()) ?? 'apparel'
}

function inferColorCode(color: string): string {
  const normalized = color.toLowerCase()
  if (normalized.includes('black')) return '#111111'
  if (normalized.includes('white')) return '#ffffff'
  if (normalized.includes('blue') || normalized.includes('navy')) return '#1d4ed8'
  if (normalized.includes('red')) return '#dc2626'
  if (normalized.includes('green') || normalized.includes('olive')) return '#15803d'
  if (normalized.includes('grey') || normalized.includes('gray')) return '#9ca3af'
  if (normalized.includes('brown') || normalized.includes('chocolate')) return '#78350f'
  return '#cccccc'
}

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
}
