import type { Prisma } from '@prisma/client'
import { UploadThingError } from 'uploadthing/server'
import { db } from '@/db'

export const OWNER_HOURLY_LIMIT = 10
export const GLOBAL_HOURLY_LIMIT = 200
export const OWNER_HOURLY_FILES = 30
export const GLOBAL_HOURLY_FILES = 300

function lastHour(now: Date) {
  return { gte: new Date(now.getTime() - 3_600_000), lte: now }
}

function rejectOverQuota(): never {
  // UploadThing 7.7.4 has no code for HTTP 429. FORBIDDEN uses the client's generic message.
  throw new UploadThingError({ code: 'FORBIDDEN' })
}

export async function checkUploadQuota(ownerTokenHash: string, now: Date) {
  const createdAt = lastHour(now)
  const [ownerCount, totalCount] = await Promise.all([
    db.configuration.count({ where: { createdAt, guestTokenHash: ownerTokenHash } }),
    db.configuration.count({ where: { createdAt } }),
  ])
  if (ownerCount >= OWNER_HOURLY_LIMIT || totalCount >= GLOBAL_HOURLY_LIMIT) {
    rejectOverQuota()
  }
}

// Every uploaded file counts, crops included. A signed-in visitor cannot reset the count by dropping the cookie.
export async function checkFileQuota(owner: { userId: string | null; tokenHash: string | null }, now: Date) {
  const createdAt = lastHour(now)
  const matches: Prisma.UploadedFileWhereInput[] = []
  if (owner.tokenHash) matches.push({ ownerTokenHash: owner.tokenHash })
  if (owner.userId) matches.push({ userId: owner.userId })
  const [ownerCount, totalCount] = await Promise.all([
    db.uploadedFile.count({ where: { createdAt, OR: matches } }),
    db.uploadedFile.count({ where: { createdAt } }),
  ])
  if (ownerCount >= OWNER_HOURLY_FILES || totalCount >= GLOBAL_HOURLY_FILES) rejectOverQuota()
}
