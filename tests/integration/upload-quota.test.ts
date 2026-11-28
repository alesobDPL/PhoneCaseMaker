import { mockKindeUser } from '../helpers/auth'
import { UploadThingError } from 'uploadthing/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db'
import { prepareUpload } from '@/lib/configurations/handle-upload'
import { hashOwnerToken } from '@/lib/configurations/owner'
import { newOwnerToken } from '@/lib/configurations/owner-cookie'
import { checkUploadQuota } from '@/lib/configurations/upload-quota'
import { createConfiguration, resetDb } from '../helpers/db'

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

describe('upload quota', () => {
  beforeEach(async () => {
    await resetDb()
    mockKindeUser(null)
  })
  afterEach(() => vi.restoreAllMocks())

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

  it('allows an owned crop replacement without querying the quota', async () => {
    const { id } = await createConfiguration({ guestTokenHash: ownerTokenHash })
    await seedConfigurations(199, new Date(), false)
    const count = vi.spyOn(db.configuration, 'count')
    await expect(prepareUpload({ configId: id })).resolves.toMatchObject({ configId: id })
    expect(count).not.toHaveBeenCalled()
    expect(await db.configuration.count()).toBe(200)
  })
})
