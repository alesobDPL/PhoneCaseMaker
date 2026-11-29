'use server'

import { createTranslator } from 'next-intl'
import { z } from 'zod'
import { getConfigurationOwner, ownerWhere } from '@/lib/configurations/owner'
import { PRICE_LIST } from '@/config/products'
import { db } from '@/db'
import { routing } from '@/i18n/routing'
import { getCurrencyPreference } from '@/lib/currency-preference'
import { snapshotFromConfiguration } from '@/lib/orders/order-snapshot'
import { calculatePrice } from '@/lib/pricing'
import { stripe } from '@/lib/stripe'

export type CheckoutErrorCode = 'unauthenticated' | 'not_found' | 'incomplete' | 'invalid_currency' | 'stripe_error'

const checkoutInput = z.object({ configId: z.string().cuid(), locale: z.enum(routing.locales) })

async function openSessionUrl(sessionId: string | null) {
  if (!sessionId) return null
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId)
    return session.status === 'open' ? session.url : null
  } catch {
    return null
  }
}

async function expireOtherSessions(userId: string, configurationId: string, orderId: string) {
  const others = await db.order.findMany({
    where: { userId, configurationId, id: { not: orderId }, isPaid: false, stripeSessionId: { not: null } },
    select: { id: true, stripeSessionId: true },
  })
  for (const other of others) {
    if (!other.stripeSessionId) continue
    try {
      const session = await stripe.checkout.sessions.retrieve(other.stripeSessionId)
      if (session.status === 'open') await stripe.checkout.sessions.expire(other.stripeSessionId)
    } catch {
      console.warn('Unable to expire previous checkout session', { orderId: other.id, sessionId: other.stripeSessionId })
    }
  }
}

export async function createCheckoutSession(
  input: { configId: string; locale: string },
): Promise<{ url: string } | { error: CheckoutErrorCode }> {
  const parsed = checkoutInput.safeParse(input)
  if (!parsed.success) return { error: 'not_found' }
  const { configId, locale } = parsed.data
  const owner = await getConfigurationOwner()
  const { userId } = owner
  if (!userId) return { error: 'unauthenticated' }

  const configuration = await db.configuration.findUnique({ where: { id: configId, ...ownerWhere(owner) } })
  if (!configuration) return { error: 'not_found' }
  const snapshot = snapshotFromConfiguration(configuration)
  if (!snapshot) return { error: 'incomplete' }

  const preferredCurrency = await getCurrencyPreference()
  if (!Object.hasOwn(PRICE_LIST, preferredCurrency)) return { error: 'invalid_currency' }

  if (configuration.userId === null) {
    const { count } = await db.configuration.updateMany({
      where: { id: configId, userId: null, guestTokenHash: owner.tokenHash },
      data: { userId },
    })
    if (count === 0) return { error: 'not_found' }
  }

  const { amount, currency } = calculatePrice(snapshot, preferredCurrency)
  const { default: messages } = await import(`../../../../../messages/${locale}/configure.json`)
  const t = createTranslator({ locale, messages, namespace: 'checkout' })

  const existing = await db.order.findFirst({
    where: {
      userId,
      configurationId: configuration.id,
      isPaid: false,
      currency,
      amountCents: amount,
      ...snapshot,
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, stripeSessionId: true },
  })

  const { id: orderId, stripeSessionId } = existing ?? await db.order.create({
    data: { amountCents: amount, currency, userId, configurationId: configuration.id, ...snapshot },
    select: { id: true, stripeSessionId: true },
  })
  const storedUrl = await openSessionUrl(stripeSessionId)
  if (storedUrl) return { url: storedUrl }

  const baseUrl = `${process.env.NEXT_PUBLIC_SERVER_URL}/${locale}`
  try {
    const session = await stripe.checkout.sessions.create({
      locale,
      success_url: `${baseUrl}/thank-you?orderId=${orderId}`,
      cancel_url: `${baseUrl}/configure/preview?id=${configuration.id}`,
      mode: 'payment',
      payment_method_types: ['card'],
      shipping_address_collection: { allowed_countries: ['CL', 'US', 'DE'] },
      metadata: { userId, orderId },
      line_items: [{
        quantity: 1,
        price_data: {
          currency,
          unit_amount: amount,
          product_data: {
            name: t('productName'),
            images: [snapshot.imageUrl],
          },
        },
      }],
    })

    const { count } = await db.order.updateMany({
      where: { id: orderId, stripeSessionId, isPaid: false },
      data: { stripeSessionId: session.id },
    })
    let url = session.url
    if (count === 0) {
      await stripe.checkout.sessions.expire(session.id).catch(() => undefined)
      const current = await db.order.findUnique({
        where: { id: orderId }, select: { isPaid: true, stripeSessionId: true },
      })
      url = current && !current.isPaid ? await openSessionUrl(current.stripeSessionId) : null
    }
    if (!url) return { error: 'stripe_error' }
    if (!existing) {
      await expireOtherSessions(userId, configuration.id, orderId).catch(() => {
        console.warn('Unable to look up previous checkout sessions', { orderId })
      })
    }
    return { url }
  } catch {
    return { error: 'stripe_error' }
  }
}
