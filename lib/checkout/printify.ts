import type { OrderItem } from '@/lib/db/orders'
import { calculateStripeTax, type StripeTaxCalculation } from './stripe-tax'
import {
  fetchPrintifyProduct,
  getPrintifyToken,
  printifyRequest,
  resolvePrintifyShopId,
} from '@/lib/printify/client'
import {
  parseCheckoutAddress,
  parseCheckoutItems,
  type CheckoutAddress,
  type CheckoutCartItem,
} from './printful'

export { parseCheckoutAddress, parseCheckoutItems }
export type { CheckoutAddress, CheckoutCartItem }

export interface PrintifyPricedItem extends OrderItem {
  priceCents: number
  printifyProductId: string
  printifyVariantId: number
}

export interface PrintifyShippingRate {
  id: string
  name: string
  amountCents: number
  currency: string
}

const SHIPPING_METHODS = [
  { field: 'standard', id: '1', name: 'Standard' },
  { field: 'priority', id: '2', name: 'Priority' },
  { field: 'printify_express', id: '3', name: 'Printify Express' },
  { field: 'economy', id: '4', name: 'Economy' },
] as const

export async function getPricedPrintifyItems(
  items: CheckoutCartItem[],
  token = getPrintifyToken(),
  shopId?: string,
): Promise<PrintifyPricedItem[]> {
  const resolvedShopId = shopId ?? await resolvePrintifyShopId(token)
  const productIds = [...new Set(items.map((item) => item.productId))]
  const products = await Promise.all(productIds.map((id) =>
    fetchPrintifyProduct(resolvedShopId, id, token),
  ))
  const productsById = new Map(products.map((product) => [product.id, product]))

  return items.map((item) => {
    const product = productsById.get(item.productId)
    const variant = product?.variants.find((candidate) =>
      candidate.id === Number(item.variantId) &&
      candidate.is_enabled !== false &&
      candidate.is_available !== false,
    )
    if (
      !product ||
      !variant ||
      !Number.isSafeInteger(variant.price) ||
      variant.price < 1
    ) {
      throw new Error('A product in your cart is no longer available.')
    }

    return {
      id: item.variantId,
      productId: product.id,
      variantId: item.variantId,
      title: product.title,
      color: item.color,
      size: item.size,
      image: item.image,
      price: variant.price / 100,
      priceCents: variant.price,
      quantity: item.quantity,
      currency: 'USD',
      printifyProductId: product.id,
      printifyVariantId: variant.id,
    }
  })
}

export async function getPrintifyShippingRates(
  items: PrintifyPricedItem[],
  address: CheckoutAddress,
  token = getPrintifyToken(),
  shopId?: string,
): Promise<PrintifyShippingRate[]> {
  if (items.length === 0) throw new Error('Your cart is empty.')
  const resolvedShopId = shopId ?? await resolvePrintifyShopId(token)
  const products = await Promise.all(
    [...new Set(items.map((item) => item.productId))].map((id) =>
      fetchPrintifyProduct(resolvedShopId, id, token),
    ),
  )
  const canUseEconomy = address.country === 'US' &&
    products.every((product) => product.is_economy_shipping_enabled === true)

  const payload = await printifyRequest<unknown>(
    `/shops/${encodeURIComponent(resolvedShopId)}/orders/shipping.json`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        line_items: items.map((item) => ({
          product_id: item.printifyProductId,
          variant_id: item.printifyVariantId,
          quantity: item.quantity,
        })),
        address_to: toPrintifyAddress(address),
      }),
    },
  )
  if (!isRecord(payload)) throw new Error('Printify returned invalid shipping rates.')

  return SHIPPING_METHODS.flatMap((method): PrintifyShippingRate[] => {
    if (method.field === 'economy' && !canUseEconomy) return []
    const amount = payload[method.field]
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0) return []
    return [{
      id: method.id,
      name: method.name,
      amountCents: amount,
      currency: 'USD',
    }]
  })
}

export async function calculatePrintifyTax(
  items: PrintifyPricedItem[],
  address: CheckoutAddress,
  shippingCents: number,
  stripeSecret: string,
): Promise<StripeTaxCalculation> {
  return calculateStripeTax(
    stripeSecret,
    items.map((item) => ({
      variantId: item.variantId,
      quantity: 1,
      priceCents: item.priceCents * item.quantity,
    })),
    address,
    shippingCents,
    'USD',
  )
}

export function getPrintifySubtotal(items: PrintifyPricedItem[]): number {
  return items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0)
}

export function getPrintifyShippingMethod(rateId: string): number | null {
  const method = Number(rateId)
  return Number.isInteger(method) && SHIPPING_METHODS.some((candidate) => Number(candidate.id) === method)
    ? method
    : null
}

function toPrintifyAddress(address: CheckoutAddress) {
  const nameParts = address.name.trim().split(/\s+/)
  const firstName = nameParts.shift() || address.name
  return {
    first_name: firstName,
    last_name: nameParts.join(' ') || firstName,
    address1: address.address1,
    address2: address.address2 || '',
    city: address.city,
    region: address.state || '',
    country: address.country,
    zip: address.zip || '',
    email: address.email,
    phone: address.phone || '',
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
