import type { Prisma } from '@prisma/client'
import { UploadThingError } from 'uploadthing/server'
import { FILE_GRACE_MS } from '@/config/retention'
import { db } from '@/db'
import { ensureSessionUser } from '@/lib/auth/ensure-user'
import { readImageDimensions } from '@/lib/image-dimensions'
import { parseFileUrl } from '@/lib/retention/file-keys'
import { markFilesForDeletion } from '@/lib/retention/file-queue'
import { editableWhere, getConfigurationOwner } from './owner'
import { checkFileQuota, checkUploadQuota } from './upload-quota'

type UploadMetadata = {
  configId: string | null
  userId: string | null
  ownerTokenHash: string | null
}

export async function prepareUpload({ configId }: { configId?: string }): Promise<UploadMetadata> {
  const sessionOwner = await getConfigurationOwner()
  // A signed-in user without a User row (or without email in the token) must not break the upload.
  const user = sessionOwner.userId ? await ensureSessionUser() : null
  const owner = { ...sessionOwner, userId: user?.id ?? null }
  if (configId === undefined) {
    if (!owner.tokenHash) throw new UploadThingError({ code: 'FORBIDDEN' })
    await checkUploadQuota(owner.tokenHash, new Date())
  } else {
    const configuration = await db.configuration.findUnique({
      where: { id: configId, ...editableWhere(owner) },
      select: { id: true },
    })
    if (!configuration) throw new UploadThingError({ code: 'NOT_FOUND' })
  }
  // After the ownership check, so that a foreign configuration does not reveal the quota.
  await checkFileQuota(owner, new Date())
  return { configId: configId ?? null, userId: owner.userId, ownerTokenHash: owner.tokenHash }
}

// The previous crop goes to the deletion queue in the same transaction that replaces it.
async function replaceCrop(
  tx: Prisma.TransactionClient,
  configId: string,
  owner: { userId: string | null; tokenHash: string | null },
  crop: { key: string; url: string },
) {
  // Locks the row so that simultaneous crops replace each other one at a time.
  const [previous] = await tx.$queryRaw<{ croppedImageUrl: string | null; createdAt: Date }[]>`
    SELECT "croppedImageUrl", "createdAt" FROM "Configuration" WHERE "id" = ${configId} FOR UPDATE
  `
  const { count } = await tx.configuration.updateMany({
    where: { id: configId, ...editableWhere(owner) },
    data: { croppedImageUrl: crop.url },
  })
  if (!previous || count === 0) throw new UploadThingError({ code: 'NOT_FOUND' })

  const { croppedImageUrl, createdAt } = previous
  if (croppedImageUrl === null) return
  const parsed = parseFileUrl(croppedImageUrl)
  if (parsed.kind === 'key' && parsed.key !== crop.key) {
    await markFilesForDeletion(tx, [{ url: croppedImageUrl, createdAt }], new Date())
  }
}

export async function completeUpload(
  { configId, userId, ownerTokenHash }: UploadMetadata,
  file: { key: string; url: string },
): Promise<{ configId: string }> {
  const { key, url } = file
  // Registered before validating: a rejected or interrupted upload stays queued for deletion.
  // A repeated notification leaves the existing row untouched.
  await db.uploadedFile.createMany({
    data: [{ key, ownerTokenHash, userId, deleteAfter: new Date(Date.now() + FILE_GRACE_MS) }],
    skipDuplicates: true,
  })
  let bytes: Uint8Array
  try {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Image download failed with status ${response.status}`)
    bytes = new Uint8Array(await response.arrayBuffer())
  } catch {
    throw new UploadThingError({ code: 'BAD_REQUEST' })
  }
  const dimensions = readImageDimensions(bytes)
  if (!dimensions || dimensions.width < 1 || dimensions.height < 1 ||
      dimensions.width > 10000 || dimensions.height > 10000) {
    throw new UploadThingError({ code: 'BAD_REQUEST' })
  }
  const { width, height } = dimensions

  return db.$transaction(async tx => {
    let savedId = configId
    if (savedId === null) {
      const configuration = await tx.configuration.create({
        data: { userId, guestTokenHash: ownerTokenHash, imageUrl: url, width, height },
        select: { id: true },
      })
      savedId = configuration.id
    } else {
      await replaceCrop(tx, savedId, { userId, tokenHash: ownerTokenHash }, { key, url })
    }
    await tx.uploadedFile.update({ where: { key }, data: { deleteAfter: null } })
    return { configId: savedId }
  })
}
