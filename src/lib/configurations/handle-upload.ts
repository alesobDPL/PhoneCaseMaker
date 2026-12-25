import { UploadThingError } from 'uploadthing/server'
import { db } from '@/db'
import { ensureSessionUser } from '@/lib/auth/ensure-user'
import { readImageDimensions } from '@/lib/image-dimensions'
import { editableWhere, getConfigurationOwner } from './owner'
import { checkUploadQuota } from './upload-quota'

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
  return { configId: configId ?? null, userId: owner.userId, ownerTokenHash: owner.tokenHash }
}

export async function completeUpload({ configId, userId, ownerTokenHash }: UploadMetadata, url: string) {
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

  if (configId === null) {
    const configuration = await db.configuration.create({
      data: { userId, guestTokenHash: ownerTokenHash, imageUrl: url, width, height },
      select: { id: true },
    })
    return { configId: configuration.id }
  }

  const owner = { userId, tokenHash: ownerTokenHash }
  const { count } = await db.configuration.updateMany({
    where: { id: configId, ...editableWhere(owner) },
    data: { croppedImageUrl: url },
  })
  if (count === 0) throw new UploadThingError({ code: 'NOT_FOUND' })
  return { configId }
}
