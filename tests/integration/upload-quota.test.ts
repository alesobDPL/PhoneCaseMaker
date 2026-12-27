import { mockKindeUser } from '../helpers/auth'
import { randomUUID } from 'node:crypto'
import { UploadThingError } from 'uploadthing/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db'
import { completeUpload, prepareUpload } from '@/lib/configurations/handle-upload'
import { hashOwnerToken } from '@/lib/configurations/owner'
import { newOwnerToken } from '@/lib/configurations/owner-cookie'
import { checkFileQuota, checkUploadQuota } from '@/lib/configurations/upload-quota'
import { createConfiguration, createUser, resetDb } from '../helpers/db'

const token = newOwnerToken()
const ownerTokenHash = hashOwnerToken(token)
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: token }) }) }))

function seedConfigurations(count: number, createdAt: Date, sameOwner: boolean) {
  return db.configuration.createMany({
    data: Array.from({ length: count }, () => ({
      width: 1, height: 1, imageUrl: 'https://example.com/image.png', createdAt,
      guestTokenHash: sameOwner ? ownerTokenHash : hashOwnerToken(newOwnerToken()),
    })),
  })
}

function seedFiles(count: number, row: { ownerTokenHash?: string; userId?: string; createdAt?: Date }) {
  return db.uploadedFile.createMany({ data: Array.from({ length: count }, () => ({ key: randomUUID(), ...row })) })
}

function uploaded(key: string) {
  return { key, url: `https://example-app.ufs.sh/f/${key}` }
}

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==',
  'base64',
)

describe('upload quota', () => {
  beforeEach(async () => {
    await resetDb()
    mockKindeUser(null)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(png)))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('admits the tenth new configuration for a cookie and rejects the eleventh', async () => {
    const now = new Date()
    await seedConfigurations(9, now, true)
    await expect(prepareUpload({})).resolves.toMatchObject({ ownerTokenHash })
    await seedConfigurations(1, now, true)
    const attempt = prepareUpload({})
    await expect(attempt).rejects.toBeInstanceOf(UploadThingError)
    await expect(attempt).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await db.configuration.count()).toBe(10)
  })

  it('excludes configurations older than an hour', async () => {
    const now = new Date()
    await seedConfigurations(10, new Date(now.getTime() - 3_600_001), true)
    await expect(checkUploadQuota(ownerTokenHash, now)).resolves.toBeUndefined()
  })

  it('enforces the global limit across different cookies', async () => {
    const now = new Date()
    await seedConfigurations(199, now, false)
    await expect(prepareUpload({})).resolves.toMatchObject({ ownerTokenHash })
    await seedConfigurations(1, now, false)
    const attempt = prepareUpload({})
    await expect(attempt).rejects.toBeInstanceOf(UploadThingError)
    await expect(attempt).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await db.configuration.count()).toBe(200)
  })

  it('admits the thirtieth upload of a visitor, originals and crops alike, and rejects the next', async () => {
    const { id } = await createConfiguration({ guestTokenHash: ownerTokenHash })
    await seedFiles(28, { ownerTokenHash })
    await completeUpload(await prepareUpload({}), uploaded('original'))
    const crop = await prepareUpload({ configId: id })
    await completeUpload(crop, uploaded('crop'))
    expect(await db.uploadedFile.count({ where: { ownerTokenHash } })).toBe(30)
    for (const input of [{}, { configId: id }]) {
      const attempt = prepareUpload(input)
      await expect(attempt).rejects.toBeInstanceOf(UploadThingError)
      await expect(attempt).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
  })

  it('enforces the global file limit across visitors, also for crops', async () => {
    const { id } = await createConfiguration({ guestTokenHash: ownerTokenHash })
    await seedFiles(299, {})
    await expect(prepareUpload({ configId: id })).resolves.toMatchObject({ configId: id })
    await expect(prepareUpload({})).resolves.toMatchObject({ ownerTokenHash })
    await seedFiles(1, {})
    await expect(prepareUpload({ configId: id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(prepareUpload({})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('excludes files older than an hour', async () => {
    const now = new Date()
    const createdAt = new Date(now.getTime() - 3_600_001)
    await seedFiles(30, { ownerTokenHash, createdAt })
    await seedFiles(300, { createdAt })
    await expect(checkFileQuota({ userId: null, tokenHash: ownerTokenHash }, now)).resolves.toBeUndefined()
  })

  it('counts the uploads of a signed-in user made with another cookie', async () => {
    const user = await createUser()
    await seedFiles(30, { userId: user.id, ownerTokenHash: hashOwnerToken(newOwnerToken()) })
    await expect(prepareUpload({})).resolves.toMatchObject({ ownerTokenHash })
    mockKindeUser(user)
    await expect(prepareUpload({})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('does not count rows of other visitors for an owner without identifiers', async () => {
    await seedFiles(30, {})
    await expect(checkFileQuota({ userId: null, tokenHash: null }, new Date())).resolves.toBeUndefined()
  })

  it('answers NOT_FOUND for a foreign crop even with the quota exhausted', async () => {
    const { id } = await createConfiguration({ guestTokenHash: hashOwnerToken(newOwnerToken()) })
    await seedFiles(30, { ownerTokenHash })
    await expect(prepareUpload({ configId: id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
