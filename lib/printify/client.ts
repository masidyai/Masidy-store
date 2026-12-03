import { env } from 'cloudflare:workers'
import type { Product } from '@/lib/products/types'
import {
  normalizePrintifyProduct,
  type PrintifyProduct,
  type PrintifyProductImage,
  type PrintifyProductOption,
  type PrintifyProductVariant,
} from './normalize'

export type {
  PrintifyProduct,
  PrintifyProductImage,
  PrintifyProductOption,
  PrintifyProductVariant,
}

const API_BASE = 'https://api.printify.com/v1'
const CACHE_SECONDS = 300
const CACHE_TTL_MS = CACHE_SECONDS * 1000

interface PrintifyShop {
  id: number
  title?: string
}

interface ProductPage {
  data: PrintifyProduct[]
  last_page?: number
}

interface PrintifyRequestInit extends RequestInit {
  next?: { revalidate: number }
}

const catalogCache = new Map<string, { expiresAt: number; value: Promise<Product[]> }>()

export function getPrintifyToken(): string {
  const token = env.PRINTIFY_API_TOKEN
  if (!token) throw new Error('Printify is not configured: PRINTIFY_API_TOKEN is missing.')
  return token
}

export async function resolvePrintifyShopId(token = getPrintifyToken()): Promise<string> {
  const configuredShopId = env.PRINTIFY_SHOP_ID
  if (configuredShopId) {
    if (!/^\d+$/.test(configuredShopId)) {
      throw new Error('PRINTIFY_SHOP_ID must be a numeric Printify shop ID.')
    }
    return configuredShopId
  }

  const shops = await printifyRequest<PrintifyShop[]>('/shops.json', token)
  if (shops.length !== 1 || !Number.isSafeInteger(shops[0]?.id)) {
    throw new Error('Set PRINTIFY_SHOP_ID when the Printify account has zero or multiple shops.')
  }
  return String(shops[0].id)
}

export async function printifyRequest<T>(
  path: string,
  token = getPrintifyToken(),
  init?: PrintifyRequestInit,
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Masidy Store',
      ...init?.headers,
    },
  })

  if (!response.ok) {
    throw new Error(`Printify API request failed (${response.status}).`)
  }
  return await response.json() as T
}

export async function fetchPrintifyProduct(
  shopId: string,
  productId: string,
  token = getPrintifyToken(),
): Promise<PrintifyProduct> {
  return printifyRequest<PrintifyProduct>(
    `/shops/${encodeURIComponent(shopId)}/products/${encodeURIComponent(productId)}.json`,
    token,
  )
}

async function fetchProducts(token: string, shopId: string): Promise<PrintifyProduct[]> {
  const firstPage = await printifyRequest<ProductPage>(
    `/shops/${encodeURIComponent(shopId)}/products.json?limit=50&page=1`,
    token,
    { next: { revalidate: CACHE_SECONDS } },
  )
  if (!Array.isArray(firstPage.data)) {
    throw new Error('Printify returned an invalid product list.')
  }

  const pages = [firstPage]
    const lastPage = firstPage.last_page ?? 1
    if (lastPage > 1) {
      const remainingPages = await Promise.all(
        Array.from({ length: lastPage - 1 }, (_, index) =>
          printifyRequest<ProductPage>(
            `/shops/${encodeURIComponent(shopId)}/products.json?limit=50&page=${index + 2}`,
            token,
            { next: { revalidate: CACHE_SECONDS } },
          ),
        ),
      )
      pages.push(...remainingPages)
    }

    return pages.flatMap((page) => page.data)
  }

  export async function fetchPrintifyProducts(): Promise<Product[]> {
    const token = getPrintifyToken()
    const shopId = await resolvePrintifyShopId(token)

    const cached = catalogCache.get(shopId)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value
    }

    const value = fetchProducts(token, shopId).then((products) =>
      products
        .filter((product) => product.visible !== false)
        .map(normalizePrintifyProduct)
        .filter((product): product is Product => product !== null),
    )

    const entry = { expiresAt: Date.now() + CACHE_TTL_MS, value }
    catalogCache.set(shopId, entry)

      try {
        return await value
      } catch(error) {
        if (catalogCache.get(shopId) === entry) {
          catalogCache.delete(shopId)
        }
        throw error
      }
    }
