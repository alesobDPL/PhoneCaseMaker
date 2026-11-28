import sharp from 'sharp'
import { UploadThingError } from 'uploadthing/server'
import { db } from '@/db'
import { editableWhere, getConfigurationOwner } from './owner'

type UploadMetadata = {
  configId: string | null
  userId: string | null
  ownerTokenHash: string | null
}

export async function prepareUpload({ configId }: { configId?: string }): Promise<UploadMetadata> {
  const owner = await getConfigurationOwner()
  if (configId === undefined) {
    if (!owner.tokenHash) throw new UploadThingError({ code: 'FORBIDDEN' })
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
  const response = await fetch(url)
  const { width, height } = await sharp(await response.arrayBuffer()).metadata()

  if (configId === null) {
    const configuration = await db.configuration.create({
      data: { userId, guestTokenHash: ownerTokenHash, imageUrl: url, width: width || 500, height: height || 500 },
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
