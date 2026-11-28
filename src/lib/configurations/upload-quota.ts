import { UploadThingError } from 'uploadthing/server'
import { db } from '@/db'

export const OWNER_HOURLY_LIMIT = 10
export const GLOBAL_HOURLY_LIMIT = 200

export async function checkUploadQuota(ownerTokenHash: string, now: Date) {
  const createdAt = { gte: new Date(now.getTime() - 3_600_000), lte: now }
  const [ownerCount, totalCount] = await Promise.all([
    db.configuration.count({ where: { createdAt, guestTokenHash: ownerTokenHash } }),
    db.configuration.count({ where: { createdAt } }),
  ])
  if (ownerCount >= OWNER_HOURLY_LIMIT || totalCount >= GLOBAL_HOURLY_LIMIT) {
    // UploadThing 7.7.4 has no code for HTTP 429. FORBIDDEN uses the client's generic message.
    throw new UploadThingError({ code: 'FORBIDDEN' })
  }
}
