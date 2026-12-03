import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Order } from '../lib/db/orders'
import { submitPaidOrderToPrintify } from '../lib/printify/orders'

const paidOrder: Order = {
  id: 'order-123',
  userId: 'guest-123',
  stripeSessionId: 'pi_123',
  email: 'customer@example.com',
  status: 'confirmed',
  items: [{
    id: '84',
    productId: '5b05842f3921c9547531758d',
    variantId: '84',
    title: 'Masidy Tee',
    color: 'Black',
    size: 'M',
    image: 'https://example.com/tee.png',
    price: 26.49,
    quantity: 2,
    currency: 'USD',
  }],
  subtotal: 52.98,
  shippingCost: 5.74,
  tax: 0,
  total: 58.72,
  currency: 'USD',
  shippingAddress: {
    name: 'Customer Example',
    email: 'customer@example.com',
    address1: '12 Example Street',
    address2: 'Apartment 3',
    city: 'Rome',
    state: 'RM',
    zip: '00100',
    country: 'IT',
  },
  createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z',
}

test('paid orders are created in Printify and sent to production', async () => {
  const originalFetch = globalThis.fetch
  const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = []
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string'
      ? JSON.parse(init.body) as Record<string, unknown>
      : undefined
    requests.push({ url, method, body })

    if (method === 'GET') {
      return Response.json({ id: 'printify-order-1', sent_to_production_at: null })
    }
    if (url.endsWith('/orders.json')) {
      return Response.json({ id: 'printify-order-1' })
    }
    return new Response(null, { status: 202 })
  }

  try {
    const orderId = await submitPaidOrderToPrintify(paidOrder, 1, 'test-token', '12345')
    assert.equal(orderId, 'printify-order-1')
    assert.equal(requests.length, 3)
    assert.equal(requests[0]?.url, 'https://api.printify.com/v1/shops/12345/orders.json')
    assert.equal(requests[0]?.method, 'POST')
    assert.deepEqual(requests[0]?.body?.line_items, [{
      product_id: '5b05842f3921c9547531758d',
      variant_id: 84,
      quantity: 2,
    }])
    assert.equal(requests[0]?.body?.shipping_method, 1)
    assert.equal(requests[2]?.url, 'https://api.printify.com/v1/shops/12345/orders/printify-order-1/send_to_production.json')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('webhook retries do not resend an existing Printify order to production', async () => {
  const originalFetch = globalThis.fetch
  const requests: Array<{ url: string; method: string }> = []
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    requests.push({ url, method })

    if (url.endsWith('/orders.json')) {
      return Response.json(
        { order: { id: 'printify-order-1' } },
        { status: 409 },
      )
    }
    return Response.json({
      id: 'printify-order-1',
      sent_to_production_at: '2026-11-26 12:00:00+00:00',
    })
  }

  try {
    const orderId = await submitPaidOrderToPrintify(paidOrder, 1, 'test-token', '12345')
    assert.equal(orderId, 'printify-order-1')
    assert.deepEqual(requests.map((request) => request.method), ['POST', 'GET'])
  } finally {
    globalThis.fetch = originalFetch
  }
})
