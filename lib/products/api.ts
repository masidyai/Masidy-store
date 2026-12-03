import type { Product, Collection } from './types'
import { MOCK_COLLECTIONS } from './mock-data'
import { fetchPrintifyProducts } from '@/lib/printify/client'

async function getRawProducts(): Promise<Product[]> {
  const products = await fetchPrintifyProducts()
  console.log(`[Masidy] Loaded ${products.length} products from Printify`)
  return products
}

export async function getProducts(options?: {
  collection?: string
  sort?: 'latest' | 'price-asc' | 'price-desc' | 'featured'
  query?: string
}): Promise<Product[]> {
  let products = await getRawProducts()

  if (options?.collection && options.collection !== 'all') {
    products = products.filter((product) => product.category === options.collection)
  }

  if (options?.query) {
    const query = options.query.toLowerCase()
    products = products.filter(
      (product) =>
        product.title.toLowerCase().includes(query) ||
        product.description.toLowerCase().includes(query) ||
        product.tags.some((tag) => tag.toLowerCase().includes(query)),
    )
  }

  switch (options?.sort) {
    case 'price-asc':
      products.sort((a, b) => a.priceRange.min - b.priceRange.min)
      break
    case 'price-desc':
      products.sort((a, b) => b.priceRange.min - a.priceRange.min)
      break
    case 'latest':
      products.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
      break
    default:
      break
  }

  return products
}

export async function getProduct(handle: string): Promise<Product | undefined> {
  const products = await getRawProducts()
  return products.find((product) => product.handle === handle)
}

export async function getRelatedProducts(handle: string, limit = 4): Promise<Product[]> {
  const products = await getRawProducts()
  const current = products.find((product) => product.handle === handle)
  if (!current) return []
  return products
    .filter((product) => product.handle !== handle && product.category === current.category)
    .slice(0, limit)
}

export async function getFeaturedProducts(limit = 3): Promise<Product[]> {
  const products = await getRawProducts()
  const featured = products.filter((product) => product.tags.includes('bestseller'))
  return (featured.length >= limit ? featured : products).slice(0, limit)
}

export async function getCollections(): Promise<Collection[]> {
  try {
    const products = await getRawProducts()
    if (products.some((product) => product.category === 'prints')) {
      return [
        ...MOCK_COLLECTIONS,
        {
          handle: 'prints',
          title: 'Prints',
          description: 'Archival posters, canvases, and wall art.',
        },
      ]
    }
  } catch {
    // Fall back to base collections if catalog fetch fails during metadata/static checks.
  }
  return MOCK_COLLECTIONS
}
