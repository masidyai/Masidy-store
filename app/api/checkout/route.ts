import { NextResponse } from 'next/server'
import { env } from 'cloudflare:workers'
import { getCurrentUser } from '@/lib/auth/session'
import {
  calculatePrintifyTax,
  getPrintifyShippingRates,
  getPrintifyShippingMethod,
  getPrintifySubtotal,
  getPricedPrintifyItems,
  parseCheckoutAddress,
  parseCheckoutItems,
  type PrintifyPricedItem,
  type PrintifyShippingRate,
} from '@/lib/checkout/printify'
import { fromMinorUnits } from '@/lib/checkout/money'
import { StripeTaxError, type StripeTaxCalculation } from '@/lib/checkout/stripe-tax'
import { getPrintifyToken, resolvePrintifyShopId } from '@/lib/printify/client'
import { createOrder, setOrderStripeSessionId, updateOrderStatus } from '@/lib/db/orders'
import { getMarketplaceCommissionRatesBps } from '@/lib/marketplace/db'
import { getActiveResellerReferral } from '@/lib/marketplace/referrals'

export async function GET() {
  const publishableKey = env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  if (!publishableKey) {
    return NextResponse.json({ message: 'Payments are not configured.' }, { status: 503 })
  }
  return NextResponse.json({ publishableKey })
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid checkout request.' }, { status: 400 })
  }

  if (!isRecord(body)) {
    return NextResponse.json({ message: 'Invalid checkout request.' }, { status: 400 })
  }

  const items = parseCheckoutItems(body.items)
  const address = parseCheckoutAddress(body.shippingAddress)
  const email = typeof body.email === 'string' ? body.email.trim() : ''
  const shippingRateId = typeof body.shippingRateId === 'string' ? body.shippingRateId : ''
  const shippingMethod = getPrintifyShippingMethod(shippingRateId)
  const expectedShippingCents = body.expectedShippingCents
  const expectedTotalCents = body.expectedTotalCents
  const expectedCurrency = typeof body.expectedCurrency === 'string'
    ? body.expectedCurrency.toUpperCase()
    : ''

  if (
    !items ||
    !address ||
    !email ||
    email !== address.email ||
    shippingMethod === null ||
    typeof expectedShippingCents !== 'number' ||
    !Number.isInteger(expectedShippingCents) ||
    expectedShippingCents < 0 ||
    typeof expectedTotalCents !== 'number' ||
    !Number.isInteger(expectedTotalCents) ||
    expectedTotalCents < 1 ||
    expectedCurrency !== 'USD'
  ) {
    return NextResponse.json({ message: 'Please check your shipping and payment details.' }, { status: 400 })
  }

  const stripeSecret = env.STRIPE_SECRET_KEY
  if (!stripeSecret) {
    return NextResponse.json({ message: 'Checkout is temporarily unavailable.' }, { status: 503 })
  }

  let pricedItems: PrintifyPricedItem[] | undefined
  let rate: PrintifyShippingRate | undefined
  let tax: StripeTaxCalculation | undefined
  let subtotalCents = 0
  try {
    const printifyToken = getPrintifyToken()
    const shopId = await resolvePrintifyShopId(printifyToken)
    pricedItems = await getPricedPrintifyItems(items, printifyToken, shopId)
    const rates = await getPrintifyShippingRates(pricedItems, address, printifyToken, shopId)
    rate = rates.find((candidate) =>
      candidate.id === shippingRateId && candidate.amountCents === expectedShippingCents,
    )
    if (rate) {
      subtotalCents = getPrintifySubtotal(pricedItems)
      tax = await calculatePrintifyTax(pricedItems, address, rate.amountCents, stripeSecret)
    }
  } catch (error) {
    console.error('[Checkout] Could not verify Printify prices and shipping:', error)
    return NextResponse.json(
      { message: error instanceof StripeTaxError ? error.message : 'Could not verify shipping. Please try again.' },
      { status: error instanceof StripeTaxError ? error.status : 502 },
    )
  }

  if (
    !pricedItems ||
    !rate ||
    !tax ||
    tax.currency !== expectedCurrency ||
    tax.totalCents !== expectedTotalCents
  ) {
    return NextResponse.json(
      { message: 'Shipping or tax prices changed. Please calculate them again.' },
      { status: 409 },
    )
  }

  let order
  try {
    const user = await getCurrentUser()
    const referralCandidate = await getActiveResellerReferral()
    const referral = referralCandidate?.userId === user?.id ? null : referralCandidate
    const commissionSettings = referral ? await getMarketplaceCommissionRatesBps() : null
    if (referral && commissionSettings?.reseller_rate_bps == null) {
      return NextResponse.json({ message: 'Reseller commissions are not configured yet.' }, { status: 503 })
    }
    order = await createOrder({
      userId: user?.id || `guest_${crypto.randomUUID()}`,
      referrerUserId: referral?.userId,
      resellerRateBps: commissionSettings?.reseller_rate_bps ?? undefined,
      email,
      status: 'pending',
      items: pricedItems.map((item) => ({
        id: item.id,
        productId: item.productId,
        variantId: item.variantId,
        title: item.title,
        color: item.color,
        size: item.size,
        image: item.image,
        price: fromMinorUnits(item.priceCents, tax.currency),
        quantity: item.quantity,
        currency: tax.currency,
      })),
      subtotal: fromMinorUnits(subtotalCents, tax.currency),
      shippingCost: fromMinorUnits(rate.amountCents, tax.currency),
      tax: fromMinorUnits(tax.taxCents, tax.currency),
      total: fromMinorUnits(tax.totalCents, tax.currency),
      currency: tax.currency,
      shippingAddress: {
        ...address,
        state: address.state ?? '',
        zip: address.zip ?? '',
      },
    })
  } catch (error) {
    console.error('[Checkout] Failed to save the pending order:', error)
    return NextResponse.json({ message: 'Unable to save the order.' }, { status: 500 })
  }

  const params = new URLSearchParams()
  params.set('amount', String(tax.totalCents))
  params.set('currency', tax.currency.toLowerCase())
  params.set('automatic_payment_methods[enabled]', 'true')
  params.set('receipt_email', email)
  params.set('metadata[order_id]', order.id)
  params.set('metadata[shipping_method]', String(shippingMethod))
  params.set('metadata[tax_calculation_id]', tax.id)
  params.set('metadata[checkout_flow]', 'printify')
  params.set('metadata[fulfillment_mode]', 'automatic')
  params.set('shipping[name]', address.name)
  params.set('shipping[address][line1]', address.address1)
  params.set('shipping[address][city]', address.city)
  params.set('shipping[address][country]', address.country)
  if (address.address2) params.set('shipping[address][line2]', address.address2)
  if (address.state) params.set('shipping[address][state]', address.state)
  if (address.zip) params.set('shipping[address][postal_code]', address.zip)
  if (address.phone) params.set('shipping[phone]', address.phone)

  let response: Response
  try {
    response = await fetch('https://api.stripe.com/v1/payment_intents', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeSecret}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    })
  } catch (error) {
    console.error('[Checkout] Could not reach Stripe:', error)
    await updateOrderStatus(order.id, 'failed')
    return NextResponse.json({ message: 'Could not reach the payment provider.' }, { status: 502 })
  }

  let paymentIntent: unknown
  try {
    paymentIntent = await response.json()
  } catch (error) {
    console.error('[Checkout] Stripe returned invalid JSON:', error)
    await updateOrderStatus(order.id, 'failed')
    return NextResponse.json({ message: 'Could not start payment.' }, { status: 502 })
  }

  if (!response.ok) {
    const message = isRecord(paymentIntent) && isRecord(paymentIntent.error) &&
      typeof paymentIntent.error.message === 'string'
      ? paymentIntent.error.message
      : 'Could not start payment.'
    await updateOrderStatus(order.id, 'failed')
    return NextResponse.json({ message }, { status: 502 })
  }

  if (
    !isRecord(paymentIntent) ||
    typeof paymentIntent.id !== 'string' ||
    typeof paymentIntent.client_secret !== 'string'
  ) {
    console.error('[Checkout] Stripe response is missing payment intent details.')
    await updateOrderStatus(order.id, 'failed')
    return NextResponse.json({ message: 'Could not start payment.' }, { status: 502 })
  }

  try {
    await setOrderStripeSessionId(order.id, paymentIntent.id)
  } catch (error) {
    console.error('[Checkout] Could not link the Stripe payment to the order:', error)
    return NextResponse.json({ message: 'Could not prepare your order for payment.' }, { status: 500 })
  }

  return NextResponse.json({
    clientSecret: paymentIntent.client_secret,
    orderId: order.id,
    totalCents: tax.totalCents,
    currency: tax.currency,
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
