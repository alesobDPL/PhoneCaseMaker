import { FILE_ALERT_ATTEMPTS, RUN_LIMITS } from '@/config/retention'
import { loadReferencedKeys } from './file-queue'
import type { FileStore, PhaseContext, RetentionErrorCode } from './types'

// Las claves que ya fallaron se reintentan de una en una, para que una no arrastre a las demás.
const RETRY_LIMIT = 20

// Única puerta de borrado en UploadThing. Ante cualquier duda, la fila se queda.
export async function purgeFiles({ db, now, mode, deadline, files }: PhaseContext & { files: FileStore }) {
  const isDue = { deleteAfter: { lte: now } }
  const result: {
    due: number; deleted: number; failed: number; stillReferenced: number; errorCode?: RetentionErrorCode
  } = { due: 0, deleted: 0, failed: 0, stillReferenced: 0 }

  try {
    result.due = await db.uploadedFile.count({ where: isDue })

    const retries = await db.uploadedFile.findMany({
      where: { ...isDue, attempts: { gt: 0 } },
      select: { key: true },
      orderBy: [{ attempts: 'asc' }, { deleteAfter: 'asc' }, { key: 'asc' }],
      take: RETRY_LIMIT,
    })
    const fresh = await db.uploadedFile.findMany({
      where: { ...isDue, attempts: 0 },
      select: { key: true },
      orderBy: [{ deleteAfter: 'asc' }, { key: 'asc' }],
      take: RUN_LIMITS.files - retries.length,
    })
    const batches: string[][] = []
    for (let i = 0; i < fresh.length; i += RUN_LIMITS.fileBatch) {
      batches.push(fresh.slice(i, i + RUN_LIMITS.fileBatch).map(row => row.key))
    }
    batches.push(...retries.map(row => [row.key]))

    for (const batch of batches) {
      if (Date.now() >= deadline) {
        result.errorCode ??= 'budget_exhausted'
        break
      }
      // Justo antes de cada llamada: una clave puede haber ganado una referencia.
      const referenced = await loadReferencedKeys(db)
      if (referenced.unparsed > 0) return { ...result, errorCode: 'unparsed_url' as const }

      const used = batch.filter(key => referenced.keys.has(key))
      const free = batch.filter(key => !referenced.keys.has(key))
      result.stillReferenced += used.length
      if (mode !== 'delete') {
        result.deleted += free.length
        continue
      }
      if (used.length > 0) {
        await db.uploadedFile.updateMany({ where: { key: { in: used }, ...isDue }, data: { deleteAfter: null } })
      }
      if (free.length === 0) continue

      // El error no se registra: podría incluir claves o URL.
      const response = await files.deleteFiles(free).catch(() => null)
      if (!response?.success) {
        result.failed += free.length
        result.errorCode = 'files_unavailable'
        await db.uploadedFile.updateMany({ where: { key: { in: free } }, data: { attempts: { increment: 1 } } })
        const count = await db.uploadedFile.count({
          where: { key: { in: free }, attempts: { gte: FILE_ALERT_ATTEMPTS } },
        })
        if (count > 0) console.error('Files that keep failing to delete', { count })
        continue
      }
      if (response.deletedCount < free.length) {
        console.warn('Fewer files deleted than requested', {
          requested: free.length, deleted: response.deletedCount,
        })
      }
      // UploadThing ya confirmó: cuenta aunque falle el borrado de las filas.
      result.deleted += free.length
      await db.uploadedFile.deleteMany({ where: { key: { in: free } } })
    }
  } catch {
    // El error no se propaga: así se conservan los conteos de lo ya hecho.
    result.errorCode = 'unexpected'
  }
  return result
}
