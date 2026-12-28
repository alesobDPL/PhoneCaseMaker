import type { Prisma, PrismaClient } from '@prisma/client'
import { FILE_GRACE_MS } from '@/config/retention'
import { parseFileUrl } from './file-keys'

export type MarkedFile = { url: string | null; createdAt: Date }

// Marca no es borrar: si la fila ya existe solo cambia su `deleteAfter`.
export async function markFilesForDeletion(tx: Prisma.TransactionClient, files: MarkedFile[], now: Date): Promise<void> {
  const deleteAfter = new Date(now.getTime() + FILE_GRACE_MS)
  for (const { url, createdAt } of files) {
    const parsed = url === null ? null : parseFileUrl(url)
    if (parsed?.kind !== 'key') continue
    await tx.uploadedFile.upsert({
      where: { key: parsed.key },
      create: { key: parsed.key, createdAt, deleteAfter },
      update: { deleteAfter },
    })
  }
}

export async function loadReferencedKeys(db: PrismaClient): Promise<{ keys: Set<string>; unparsed: number }> {
  const select = { imageUrl: true, croppedImageUrl: true }
  const rows = [
    ...await db.configuration.findMany({ select }),
    ...await db.order.findMany({ select }),
  ]
  const keys = new Set<string>()
  let unparsed = 0
  for (const url of rows.flatMap(row => [row.imageUrl, row.croppedImageUrl])) {
    if (url === null) continue
    const parsed = parseFileUrl(url)
    if (parsed.kind === 'key') keys.add(parsed.key)
    else if (parsed.kind === 'unknown') unparsed++
  }
  return { keys, unparsed }
}
