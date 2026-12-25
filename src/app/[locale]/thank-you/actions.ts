'use server'

import { db } from '@/db'
import { getSessionUser } from '@/lib/auth/session'
import { notFound } from 'next/navigation'
import { z } from 'zod'

const orderIdSchema = z.string().min(1)

export async function getPaymentStatus({ orderId }: { orderId: string }): Promise<{ isPaid: boolean }> {
  const user = await getSessionUser()
  if (!user) notFound()

  const parsedId = orderIdSchema.safeParse(orderId)
  if (!parsedId.success) notFound()

  const order = await db.order.findFirst({
    where: { id: parsedId.data, userId: user.id },
    select: { isPaid: true },
  })

  if (!order) notFound()
  return { isPaid: order.isPaid }
}
