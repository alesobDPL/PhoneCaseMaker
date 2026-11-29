import type { PrismaClient } from '@prisma/client'
import type Stripe from 'stripe'

type SessionWithCollectedInformation = Stripe.Checkout.Session & {
  collected_information?: {
    shipping_details?: Stripe.Checkout.Session.ShippingDetails | null
  } | null
}

export function getShippingDetails(session: SessionWithCollectedInformation) {
  const collected = session.collected_information?.shipping_details
  if (collected?.address) return collected

  const legacy = session.shipping_details
  return legacy?.address ? legacy : null
}

export function addressData(address: Stripe.Address, name: string | null) {
  return {
    name: name ?? '',
    street: [address.line1, address.line2].filter(Boolean).join(', '),
    city: address.city ?? '',
    postalCode: address.postal_code ?? '',
    country: address.country ?? '',
    state: address.state,
  }
}

export async function handleCheckoutCompleted(
  session: Stripe.Checkout.Session,
  db: PrismaClient,
): Promise<'paid' | 'already_processed' | 'duplicate_payment' | 'ignored' | 'mismatch'> {
  if (session.payment_status !== 'paid') return 'ignored'
  const { orderId, userId } = session.metadata ?? {}
  if (!orderId) return 'ignored'

  return db.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: { isPaid: true, stripeSessionId: true, userId: true, amountCents: true, currency: true },
    })
    if (!order) return 'ignored'
    if (userId !== order.userId) return 'mismatch'
    if (order.isPaid) return order.stripeSessionId === session.id ? 'already_processed' : 'duplicate_payment'
    if (session.amount_total !== order.amountCents || session.currency !== order.currency) return 'mismatch'

    // Only the transaction that changes isPaid can create addresses.
    const { count } = await tx.order.updateMany({
      where: { id: orderId, isPaid: false, amountCents: order.amountCents, currency: order.currency },
      data: { isPaid: true, stripeSessionId: session.id },
    })

    if (count === 0) {
      const currentOrder = await tx.order.findUnique({
        where: { id: orderId }, select: { isPaid: true, stripeSessionId: true },
      })
      if (!currentOrder) return 'ignored'
      if (!currentOrder.isPaid) return 'mismatch'
      return currentOrder.stripeSessionId === session.id ? 'already_processed' : 'duplicate_payment'
    }

    const shipping = getShippingDetails(session)
    if (!shipping?.address) return 'paid'

    const customer = session.customer_details
    await tx.order.update({
      where: { id: orderId },
      data: {
        shippingAddress: {
          create: addressData(shipping.address, shipping.name ?? customer?.name ?? null),
        },
        ...(customer?.address ? {
          billingAddress: { create: addressData(customer.address, customer.name) },
        } : {}),
      },
    })

    return 'paid'
  })
}
