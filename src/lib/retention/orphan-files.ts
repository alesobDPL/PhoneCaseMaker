import { Prisma } from '@prisma/client'
import {
  FILE_LISTING, NON_PRODUCTION_PREFIX, ORPHAN_MIN_AGE_DAYS, ORPHAN_REVIEW_DAYS, RUN_LIMITS,
} from '@/config/retention'
import { loadReferencedKeys } from './file-queue'
import type { RetentionMode } from './mode'
import type { FileStore, PhaseContext, RetentionErrorCode } from './types'

const DAY_MS = 86_400_000
const EARLIEST_UPLOAD_MS = Date.UTC(2020, 0, 1)

type ListedFile = Awaited<ReturnType<FileStore['listFiles']>>['files'][number]

// Devuelve el listado entero o el motivo por el que no se pudo completar: nunca uno parcial.
async function listAllFiles(files: FileStore, deadline: number): Promise<ListedFile[] | RetentionErrorCode> {
  const listed = new Map<string, ListedFile>()
  let offset = 0
  try {
    for (let page = 0; page < FILE_LISTING.maxPages; page++) {
      if (Date.now() >= deadline) return 'budget_exhausted'
      const { files: batch, hasMore } = await files.listFiles({ limit: FILE_LISTING.pageSize, offset })
      for (const file of batch) listed.set(file.key, file)
      if (!hasMore) return Array.from(listed.values())
      if (batch.length === 0) break
      offset += batch.length
    }
  } catch {
    return 'files_unavailable'
  }
  return 'listing_incomplete'
}

// La documentación no dice la unidad: por debajo de 10^12 son segundos.
function uploadDate(uploadedAt: number, now: Date): Date | undefined {
  const ms = uploadedAt < 1e12 ? uploadedAt * 1000 : uploadedAt
  if (ms >= EARLIEST_UPLOAD_MS && ms <= now.getTime()) return new Date(ms)
}

export async function reconcileOrphans(
  { db, now, mode, deadline, files, orphanMode }:
  PhaseContext & { files: FileStore; orphanMode: RetentionMode },
): Promise<{ found: number; queued: number; errorCode?: RetentionErrorCode }> {
  const cancel = (errorCode?: RetentionErrorCode) => ({ found: 0, queued: 0, ...(errorCode && { errorCode }) })
  if (Date.now() >= deadline) return cancel('budget_exhausted')

  const listed = await listAllFiles(files, deadline)
  if (typeof listed === 'string') return cancel(listed)

  const referenced = await loadReferencedKeys(db)
  if (referenced.unparsed > 0) return cancel('unparsed_url')
  // Sin referencias (base vacía o solo con muestras) no se puede saber qué sobra. Es un aviso.
  if (referenced.keys.size === 0) return cancel('no_references')
  // Base de otro entorno o claves de otra aplicación.
  const present = listed.filter(file => referenced.keys.has(file.key)).length
  if (present * 2 < referenced.keys.size) return cancel('reference_mismatch')

  const registered = new Set(
    (await db.uploadedFile.findMany({ select: { key: true } })).map(row => row.key),
  )
  const oldestRecent = now.getTime() - ORPHAN_MIN_AGE_DAYS * DAY_MS
  const candidates = new Map<string, { key: string; name: string; size: number; uploadedAt: Date }>()
  for (const { key, name, size, status, uploadedAt: rawUploadedAt } of listed) {
    const uploadedAt = uploadDate(rawUploadedAt, now)
    if (status !== 'Uploaded' || !uploadedAt || uploadedAt.getTime() >= oldestRecent) continue
    if (name.startsWith(NON_PRODUCTION_PREFIX) || referenced.keys.has(key) || registered.has(key)) continue
    candidates.set(key, { key, name, size, uploadedAt })
  }

  const inventory = await db.orphanFile.findMany({
    select: { key: true, keep: true, firstSeenAt: true },
    orderBy: [{ firstSeenAt: 'asc' }, { key: 'asc' }],
  })
  const reviewedBefore = now.getTime() - ORPHAN_REVIEW_DAYS * DAY_MS
  let movable = inventory
    .filter(row => !row.keep && row.firstSeenAt.getTime() <= reviewedBefore && candidates.has(row.key))
    .slice(0, RUN_LIMITS.orphans)
    .map(row => row.key)

  if (movable.length > 0) {
    // Segunda comprobación, justo antes de encolar.
    const again = await loadReferencedKeys(db)
    if (again.unparsed > 0) return cancel('unparsed_url')
    for (const key of movable) {
      if (again.keys.has(key)) candidates.delete(key)
    }
    movable = movable.filter(key => candidates.has(key))
  }

  const keys = Array.from(candidates.keys())
  const listedKeys = new Set(listed.map(file => file.key))
  const stale = inventory.filter(row => !candidates.has(row.key))
  const gone = stale.filter(row => listedKeys.has(row.key)).map(row => row.key)
  // Una fila con `keep` que falte en el listado se conserva: puede haberse saltado entre dos páginas.
  const unlisted = stale.filter(row => !listedKeys.has(row.key)).map(row => row.key)
  // Sin tiempo no se encola, pero el inventario se guarda. Igual en simulación: los conteos coinciden.
  const outOfTime = movable.length > 0 && Date.now() >= deadline
  if (outOfTime) movable = []
  const queue = mode === 'delete' && orphanMode === 'delete'

  // Inventario y cola cambian juntos o no cambian. Se filtra con `in`, que Prisma sabe trocear.
  const queued = await db.$transaction(async tx => {
    await tx.orphanFile.deleteMany({ where: { key: { in: gone } } })
    await tx.orphanFile.deleteMany({ where: { key: { in: unlisted }, keep: false } })
    await tx.orphanFile.updateMany({ where: { key: { in: keys } }, data: { lastSeenAt: now } })
    await tx.orphanFile.createMany({
      data: Array.from(candidates.values(), file => ({ ...file, firstSeenAt: now, lastSeenAt: now })),
      skipDuplicates: true,
    })
    if (!queue || movable.length === 0) return 0

    // Borrar primero, con `keep = false` en la propia sentencia: una marca de última hora gana.
    const moved = await tx.$queryRaw<{ key: string }[]>`
      DELETE FROM "OrphanFile" WHERE "key" IN (${Prisma.join(movable)}) AND "keep" = false
      RETURNING "key"
    `
    await tx.uploadedFile.createMany({
      data: moved.map(({ key }) => ({ key, createdAt: candidates.get(key)!.uploadedAt, deleteAfter: now })),
      skipDuplicates: true,
    })
    return moved.length
  }, { timeout: 15_000 })

  // En simulación `queued` cuenta lo que habría pasado a la cola.
  const simulated = mode !== 'delete' || orphanMode !== 'delete'
  return {
    found: candidates.size,
    queued: simulated ? movable.length : queued,
    ...(outOfTime && { errorCode: 'budget_exhausted' as const }),
  }
}
