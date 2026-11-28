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

  let orderId = (await db.order.findFirst({
    where: {
      userId,
      configurationId: configuration.id,
      isPaid: false,
      currency,
      amountCents: amount,
      ...snapshot,
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  }))?.id

  if (!orderId) {
    const order = await db.order.create({
      data: { amountCents: amount, currency, userId, configurationId: configuration.id, ...snapshot },
      select: { id: true },
    })
    orderId = order.id
  }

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

    return session.url ? { url: session.url } : { error: 'stripe_error' }
  } catch {
    return { error: 'stripe_error' }
  }
}
