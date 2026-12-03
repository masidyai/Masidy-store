import type { Order } from '@/lib/db/orders'

interface PrintifyOrderDetail {
  id: string
  sent_to_production_at?: string | null
}

export async function submitPaidOrderToPrintify(
  order: Order,
  shippingMethod: number,
  token: string,
  shopId: string,
): Promise<string> {
  if (!order.shippingAddress) throw new Error('Paid order is missing its shipping address.')
  if (!Number.isInteger(shippingMethod) || shippingMethod < 1 || shippingMethod > 4) {
    throw new Error('Paid order has an invalid Printify shipping method.')
  }
  if (order.items.length === 0) throw new Error('Paid order has no items to fulfill.')

  const externalId = `masidy-${order.id}`
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'Masidy Store',
  }
  const lines = order.items.map((item, index) => {
    const variantId = Number(item.variantId)
    if (
      !item.productId ||
      !Number.isSafeInteger(variantId) ||
      variantId < 1 ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1
    ) {
      throw new Error(`Paid order contains an invalid item at position ${index + 1}.`)
    }
    return {
      product_id: item.productId,
      variant_id: variantId,
      quantity: item.quantity,
    }
  })

  const createResponse = await fetch(
    `https://api.printify.com/v1/shops/${encodeURIComponent(shopId)}/orders.json`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        external_id: externalId,
        label: externalId,
        line_items: lines,
        shipping_method: shippingMethod,
        send_shipping_notification: true,
        address_to: toPrintifyAddress(order),
      }),
    },
  )

  let orderId: string
  if (createResponse.status === 409) {
    const conflict = await readJson(createResponse)
    orderId = nestedString(conflict, 'order', 'id') ?? ''
    if (!orderId) throw new Error('Printify reported a duplicate order without returning its ID.')
  } else {
    if (!createResponse.ok) {
      throw new Error(`Printify order creation failed (${createResponse.status}).`)
    }
    const created = await readJson(createResponse)
    orderId = isRecord(created) && typeof created.id === 'string' ? created.id : ''
    if (!orderId) throw new Error('Printify returned an invalid order creation response.')
  }

  let detail = await getOrderDetail(shopId, orderId, headers)
  if (!detail.sent_to_production_at) {
    const productionResponse = await fetch(
      `https://api.printify.com/v1/shops/${encodeURIComponent(shopId)}/orders/${encodeURIComponent(orderId)}/send_to_production.json`,
      { method: 'POST', headers },
    )
    if (!productionResponse.ok) {
      detail = await getOrderDetail(shopId, orderId, headers)
      if (!detail.sent_to_production_at) {
        throw new Error(`Printify could not send the paid order to production (${productionResponse.status}).`)
      }
    }
  }

  return orderId
}

async function getOrderDetail(
  shopId: string,
  orderId: string,
  headers: Record<string, string>,
): Promise<PrintifyOrderDetail> {
  const response = await fetch(
    `https://api.printify.com/v1/shops/${encodeURIComponent(shopId)}/orders/${encodeURIComponent(orderId)}.json`,
    { headers },
  )
  if (!response.ok) throw new Error(`Printify order lookup failed (${response.status}).`)
  const result = await readJson(response)
  const record = isRecord(result) && isRecord(result.data) && isRecord(result.data.attributes)
    ? result.data.attributes
    : result
  if (!isRecord(record) || typeof record.id !== 'string') {
    throw new Error('Printify returned an invalid order detail response.')
  }
  return {
    id: record.id,
    sent_to_production_at: typeof record.sent_to_production_at === 'string'
      ? record.sent_to_production_at
      : null,
  }
}

function toPrintifyAddress(order: Order) {
  const address = order.shippingAddress
  if (!address) throw new Error('Paid order is missing its shipping address.')
  const parts = address.name.trim().split(/\s+/)
  const firstName = parts.shift() || address.name
  return {
    first_name: firstName,
    last_name: parts.join(' ') || firstName,
    address1: address.address1,
    address2: address.address2 || '',
    city: address.city,
    region: address.state || '',
    country: address.country,
    zip: address.zip || '',
    email: order.email,
    phone: address.phone || '',
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    throw new Error('Printify returned an invalid JSON response.')
  }
}

function nestedString(value: unknown, ...keys: string[]): string | null {
  let current = value
  for (const key of keys) {
    if (!isRecord(current)) return null
    current = current[key]
  }
  return typeof current === 'string' ? current : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
