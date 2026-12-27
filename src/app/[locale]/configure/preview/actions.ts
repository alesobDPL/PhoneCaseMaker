'use server'

import { createTranslator } from 'next-intl'
import { z } from 'zod'
import { getConfigurationOwner, ownerWhere } from '@/lib/configurations/owner'
import { PRICE_LIST } from '@/config/products'
import { db } from '@/db'
import { ensureSessionUser } from '@/lib/auth/ensure-user'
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
  if (!owner.userId) return { error: 'unauthenticated' }
  // First visit through "My orders" skips the auth callback, so the User row may not exist yet.
  const user = await ensureSessionUser()
  if (!user) return { error: 'unauthenticated' }
  const { id: userId } = user

  const configuration = await db.configuration.findUnique({ where: { id: configId, ...ownerWhere(owner) } })
  if (!configuration) return { error: 'not_found' }
  const snapshot = snapshotFromConfiguration(configuration)
  if (!snapshot) return { error: 'incomplete' }

  // Renueva primero la fecha de actividad: el borrado diario no toca un diseño que se está pagando (ADR-007).
  const { count: renewed } = await db.configuration.updateMany({
    where: { id: configId, ...ownerWhere(owner) }, data: { updatedAt: new Date() },
  })
  if (renewed === 0) return { error: 'not_found' }

  const preferredCurrency = await getCurrencyPreference()
  if (!Object.hasOwn(PRICE_LIST, preferredCurrency)) return { error: 'invalid_currency' }

  if (configuration.userId === null) {
    const { count } = await db.configuration.updateMany({
      where: { id: configId, userId: null, guestTokenHash: owner.tokenHash },
      data: { userId },
    })
    if (count === 0) {
      // A simultaneous call may have claimed it for this same user already.
      const claimed = await db.configuration.findUnique({
        where: { id: configId, userId }, select: { id: true },
      })
      if (!claimed) return { error: 'not_found' }
    }
  }

  const { amount, currency } = calculatePrice(snapshot, preferredCurrency)
  const { default: messages } = await import(`../../../../../messages/${locale}/configure.json`)
  const t = createTranslator({ locale, messages, namespace: 'checkout' })

  // Serialize find-or-create per user and configuration so simultaneous calls share one unpaid order.
  const { id: orderId, stripeSessionId } = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`checkout:${userId}:${configuration.id}`}))`
    const existing = await tx.order.findFirst({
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
    if (existing) {
      // Renovar el pedido hace que un borrado en curso lo salte; si el borrado ganó, se crea otro.
      const { count } = await tx.order.updateMany({ where: { id: existing.id }, data: { updated: new Date() } })
      if (count === 1) return existing
    }
    return tx.order.create({
      data: { amountCents: amount, currency, userId, configurationId: configuration.id, ...snapshot },
      select: { id: true, stripeSessionId: true },
    })
  })
  const withOtherSessionsExpired = async (url: string) => {
    await expireOtherSessions(userId, configuration.id, orderId).catch(() => {
      console.warn('Unable to look up previous checkout sessions', { orderId })
    })
    return { url }
  }
  const storedUrl = await openSessionUrl(stripeSessionId)
  if (storedUrl) return withOtherSessionsExpired(storedUrl)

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
    return await withOtherSessionsExpired(url)
  } catch {
    return { error: 'stripe_error' }
  }
}
