import type { Prisma } from '@prisma/client'
import { RETENTION_DAYS, RUN_LIMITS } from '@/config/retention'
import { markFilesForDeletion } from './file-queue'
import type { PhaseContext, RetentionErrorCode } from './types'

// Condiciones de la base para borrar un diseño (spec § 4). Se usan al seleccionar y otra vez al borrar.
function abandonedConfigurationWhere(cutoff: Date, orders: Prisma.OrderListRelationFilter) {
  return {
    updatedAt: { lt: cutoff },
    Order: orders,
    NOT: { imageUrl: { startsWith: '/samples/' } },
    // El recorte es opcional y en SQL `NOT LIKE` descarta los nulos: hay que admitirlos aparte.
    OR: [{ croppedImageUrl: null }, { NOT: { croppedImageUrl: { startsWith: '/samples/' } } }],
  } satisfies Prisma.ConfigurationWhereInput
}

export async function purgeConfigurations(
  { db, now, mode, deadline, clearedOrderIds }: PhaseContext & { clearedOrderIds: string[] },
): Promise<{ eligible: number; deleted: number; errorCode?: RetentionErrorCode }> {
  const result: { eligible: number; deleted: number; errorCode?: RetentionErrorCode } = { eligible: 0, deleted: 0 }
  if (Date.now() >= deadline) return { ...result, errorCode: 'budget_exhausted' }

  try {
    // En simulación los pedidos siguen ahí: cuenta el diseño cuyos pedidos se borrarían todos.
    const where = abandonedConfigurationWhere(
      new Date(now.getTime() - RETENTION_DAYS * 86_400_000),
      mode === 'delete' ? { none: {} } : { every: { id: { in: clearedOrderIds } } },
    )
    const configurations = await db.configuration.findMany({
      where,
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: RUN_LIMITS.configurations,
      select: { id: true, createdAt: true, imageUrl: true, croppedImageUrl: true },
    })

    for (const configuration of configurations) {
      if (Date.now() >= deadline) {
        result.errorCode = 'budget_exhausted'
        break
      }
      result.eligible++
      if (mode !== 'delete') continue
      const deleted = await db.$transaction(async tx => {
        // Si un pago lo renovó o le creó un pedido, la sentencia ya no lo encuentra.
        const { count } = await tx.configuration.deleteMany({ where: { ...where, id: configuration.id } })
        if (count !== 1) return false
        const { createdAt } = configuration
        await markFilesForDeletion(
          tx, [{ url: configuration.imageUrl, createdAt }, { url: configuration.croppedImageUrl, createdAt }], now,
        )
        return true
      })
      if (deleted) result.deleted++
    }
  } catch {
    // El error no se propaga: así se conservan los conteos de lo ya hecho.
    result.errorCode = 'unexpected'
  }
  return result
}
