'use server'

import { db } from '@/db'
import { getAuthzEnv, isAdmin } from '@/lib/authz'
import { getSessionUser } from '@/lib/auth/session'
import { OrderStatus } from '@prisma/client'
import { revalidatePath } from 'next/cache'

export async function updateOrderStatus({ orderId, status }: {
  orderId: string
  status: OrderStatus
}): Promise<void> {
  const user = await getSessionUser()
  const env = getAuthzEnv()
  if (!isAdmin(user, env)) throw new Error('Unauthorized')
  if (!Object.values(OrderStatus).includes(status)) throw new Error('Invalid order status')

  const result = await db.order.updateMany({
    where: { id: orderId, isSample: false, isPaid: true },
    data: { Status: status },
  })
  if (result.count !== 1) throw new Error('Unauthorized')
  revalidatePath('/[locale]/dashboard', 'page')
}
