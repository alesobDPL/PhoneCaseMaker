import { beforeEach, expect, it } from 'vitest'
import type Stripe from 'stripe'
import { getDashboardData } from '@/app/[locale]/dashboard/queries'
import { db } from '@/db'
import { getOrderSummary } from '@/lib/orders/get-order-summary'
import { getUserOrders } from '@/lib/orders/get-user-orders'
import { handleCheckoutCompleted } from '@/lib/orders/handle-checkout-completed'
import { createConfiguration, createOrder, resetDb } from '../helpers/db'

beforeEach(resetDb)

it('keeps the paid design in the summary, buyer history and admin dashboard', async () => {
  const configuration = await createConfiguration()
  const order = await createOrder({ configurationId: configuration.id })
  const session: Partial<Stripe.Checkout.Session> = {
    id: 'cs_test_snapshot',
    payment_status: 'paid',
    metadata: { orderId: order.id, userId: order.userId },
    amount_total: order.amountCents,
    currency: order.currency,
  }
  expect(await handleCheckoutCompleted(session as Stripe.Checkout.Session, db)).toBe('paid')
  await db.configuration.update({
    where: { id: configuration.id },
    data: {
      material: 'polycarbonate', finish: 'textured', croppedImageUrl: '/new-crop.png',
      model: 'iphone12', color: 'rose', imageUrl: '/new-original.png',
    },
  })

  const { model, material, finish, croppedImageUrl, color, imageUrl } = configuration
  const original = { model, material, finish, croppedImageUrl }
  expect((await getOrderSummary(order.id, order.userId)).configuration).toEqual(original)
  const [buyerOrder] = await getUserOrders(order.userId)
  expect(buyerOrder.configuration).toEqual({ ...original, color })
  const admin = { id: 'admin', email: 'admin@example.com' }
  const dashboard = await getDashboardData(admin, { adminUserId: admin.id, demoMode: false })
  expect(dashboard.orders[0].configuration).toMatchObject({ ...original, color, imageUrl })
})
