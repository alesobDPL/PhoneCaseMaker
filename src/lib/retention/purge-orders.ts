import type { Prisma } from '@prisma/client'
import { RETENTION_DAYS, RUN_LIMITS } from '@/config/retention'
import { markFilesForDeletion } from './file-queue'
import { loadStripeGuard, type StripeSessions } from './stripe-guard'
import type { PhaseContext, RetentionErrorCode } from './types'

const PAGE_SIZE = 100

type PurgeOrdersResult = {
  eligible: number
  deleted: number
  blocked: number
  clearedOrderIds: string[]
  errorCode?: RetentionErrorCode
}

// Condiciones de la base para borrar un pedido (spec § 4). Se usan al seleccionar y otra vez al borrar.
function abandonedOrderWhere(cutoff: Date) {
  return {
    isPaid: false,
    isSample: false,
    Status: 'awaiting_shipment',
    shippingAddressId: null,
    billingAddressId: null,
    updated: { lt: cutoff },
    // Las imágenes son opcionales y en SQL `NOT LIKE` descarta los nulos: hay que admitirlos aparte.
    AND: [
      { OR: [{ imageUrl: null }, { NOT: { imageUrl: { startsWith: '/samples/' } } }] },
      { OR: [{ croppedImageUrl: null }, { NOT: { croppedImageUrl: { startsWith: '/samples/' } } }] },
    ],
  } satisfies Prisma.OrderWhereInput
}

/**
 * Borra los pedidos abandonados que Stripe no protege. `eligible` cuenta los candidatos revisados,
 * `blocked` los que protege Stripe y `clearedOrderIds` los borrados o, en simulación, los que se borrarían.
 */
export async function purgeOrders(
  { db, now, mode, deadline, sessions }: PhaseContext & { sessions: StripeSessions },
): Promise<PurgeOrdersResult> {
  const where = abandonedOrderWhere(new Date(now.getTime() - RETENTION_DAYS * 86_400_000))
  const result: PurgeOrdersResult = { eligible: 0, deleted: 0, blocked: 0, clearedOrderIds: [] }

  try {
    if (Date.now() >= deadline) return { ...result, errorCode: 'budget_exhausted' }

    const { _min: oldest } = await db.order.aggregate({ where, _min: { createdAt: true } })
    if (!oldest.createdAt) return result
    const guard = await loadStripeGuard(sessions, oldest.createdAt)
    if ('errorCode' in guard) return { ...result, errorCode: guard.errorCode }

    let after: { id: string; updated: Date } | undefined
    for (;;) {
      // Paginación por valores y no por cursor de Prisma: la fila anterior puede haberse borrado.
      const page = await db.order.findMany({
        where: after
          ? { ...where, OR: [{ updated: { gt: after.updated } }, { updated: after.updated, id: { gt: after.id } }] }
          : where,
        orderBy: [{ updated: 'asc' }, { id: 'asc' }],
        take: PAGE_SIZE,
        select: {
          id: true, updated: true, createdAt: true, stripeSessionId: true, imageUrl: true, croppedImageUrl: true,
        },
      })
      for (const order of page) {
        // El máximo va primero: alcanzarlo no es agotar el tiempo.
        if (result.clearedOrderIds.length >= RUN_LIMITS.orders) return result
        if (Date.now() >= deadline) return { ...result, errorCode: 'budget_exhausted' }
        result.eligible++
        const verdict = await guard.check(order)
        if (verdict !== 'releasable') {
          result.blocked++
          if (verdict === 'unreconciled') console.error('Paid checkout without a paid order', { orderId: order.id })
          continue
        }
        if (mode === 'delete') {
          const deleted = await db.$transaction(async tx => {
            // Si el pago llegó o renovó el pedido, la sentencia ya no lo encuentra.
            const { count } = await tx.order.deleteMany({ where: { ...where, id: order.id } })
            if (count !== 1) return false
            const { createdAt } = order
            await markFilesForDeletion(
              tx, [{ url: order.imageUrl, createdAt }, { url: order.croppedImageUrl, createdAt }], now,
            )
            return true
          })
          if (!deleted) continue
          result.deleted++
        }
        result.clearedOrderIds.push(order.id)
      }
      if (page.length < PAGE_SIZE) return result
      after = page[page.length - 1]
    }
  } catch {
    // El error no se propaga: así se conservan los conteos y los ids de los pedidos ya borrados.
    return { ...result, errorCode: 'unexpected' }
  }
}
