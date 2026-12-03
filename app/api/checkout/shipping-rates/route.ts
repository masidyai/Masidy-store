import { NextResponse } from 'next/server'
import { env } from 'cloudflare:workers'
import {
  calculatePrintifyTax,
  getPrintifyShippingRates,
  getPrintifySubtotal,
  getPricedPrintifyItems,
  parseCheckoutAddress,
  parseCheckoutItems,
} from '@/lib/checkout/printify'
import { getPrintifyToken, resolvePrintifyShopId } from '@/lib/printify/client'
import { StripeTaxError } from '@/lib/checkout/stripe-tax'

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid shipping request.' }, { status: 400 })
  }
  if (!isRecord(body)) {
    return NextResponse.json({ message: 'Invalid shipping request.' }, { status: 400 })
  }

  const items = parseCheckoutItems(body.items)
  const address = parseCheckoutAddress(body.shippingAddress)
  if (!items || !address) {
    return NextResponse.json({ message: 'Please enter a valid cart and shipping address.' }, { status: 400 })
  }

  const stripeSecret = env.STRIPE_SECRET_KEY
  if (!stripeSecret) {
    return NextResponse.json({ message: 'Checkout is temporarily unavailable.' }, { status: 503 })
  }

  try {
    const token = getPrintifyToken()
    const shopId = await resolvePrintifyShopId(token)
    const pricedItems = await getPricedPrintifyItems(items, token, shopId)
    const rates = await getPrintifyShippingRates(pricedItems, address, token, shopId)
    if (rates.length === 0) {
      return NextResponse.json(
        { message: 'No shipping methods are available for this address and cart.' },
        { status: 422 },
      )
    }

    const subtotalCents = getPrintifySubtotal(pricedItems)
    const estimates = await Promise.all(rates.map(async (rate) => {
      const tax = await calculatePrintifyTax(pricedItems, address, rate.amountCents, stripeSecret)
      return {
        ...rate,
        taxCents: tax.taxCents,
        digitizationCents: 0,
        otherFeesCents: 0,
        subtotalCents,
        adjustmentCents: 0,
        totalCents: tax.totalCents,
      }
    }))

    return NextResponse.json({
      currency: 'USD',
      subtotalCents,
      adjustmentCents: 0,
      markupCents: 0,
      items: pricedItems.map((item) => ({
        id: item.id,
        title: item.title,
        color: item.color,
        size: item.size,
        priceCents: item.priceCents,
        quantity: item.quantity,
      })),
      rates: estimates,
    })
  } catch (error) {
    console.error('[Checkout] Printify shipping quote failed:', error)
    return NextResponse.json(
      {
        message: error instanceof StripeTaxError
          ? error.message
          : 'Could not calculate your order costs. Please check the address and try again.',
      },
      { status: error instanceof StripeTaxError ? error.status : 502 },
    )
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
