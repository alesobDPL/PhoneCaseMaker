import { mockKindeUser } from '../helpers/auth'
import { NextRequest } from 'next/server'
import { UTFiles } from 'uploadthing/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ourFileRouter } from '@/app/api/uploadthing/core'
import { FILE_GRACE_MS } from '@/config/retention'
import { db } from '@/db'
import { completeUpload, prepareUpload } from '@/lib/configurations/handle-upload'
import { hashOwnerToken } from '@/lib/configurations/owner'
import { newOwnerToken } from '@/lib/configurations/owner-cookie'
import { createConfiguration, createOrder, createUser, resetDb } from '../helpers/db'

const cookieStore = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => cookieStore }))

const token = newOwnerToken()
const ownerTokenHash = hashOwnerToken(token)
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==',
  'base64',
)
const { imageUploader } = ourFileRouter

function uploaded(key: string) {
  return { key, url: `https://example-app.ufs.sh/f/${key}` }
}

function runMiddleware(files: { name: string; type: string; size: number }[]) {
  return imageUploader.middleware({
    req: new NextRequest('https://example.com/api/uploadthing'), res: undefined, event: undefined, input: {}, files,
  })
}

function fileRow(key: string) {
  return db.uploadedFile.findUniqueOrThrow({ where: { key } })
}

// The row must expire one grace period after the call that wrote it.
async function expectQueued(key: string, startedAt: number) {
  const { deleteAfter } = await fileRow(key)
  expect(deleteAfter).not.toBeNull()
  expect(deleteAfter!.getTime()).toBeGreaterThanOrEqual(startedAt + FILE_GRACE_MS)
  expect(deleteAfter!.getTime()).toBeLessThanOrEqual(Date.now() + FILE_GRACE_MS)
}

async function cropConfiguration(previousKey: string) {
  return createConfiguration({
    guestTokenHash: ownerTokenHash, croppedImageUrl: uploaded(previousKey).url,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  })
}

describe('upload registry', () => {
  beforeEach(async () => {
    await resetDb()
    mockKindeUser(null)
    cookieStore.get.mockReturnValue({ value: token })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(png)))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('registers a valid image as a live file of its owner', async () => {
    const user = await createUser()
    mockKindeUser(user)
    const { configId } = await completeUpload(await prepareUpload({}), uploaded('original'))
    expect(await fileRow('original')).toMatchObject({ ownerTokenHash, userId: user.id, deleteAfter: null })
    expect(await db.configuration.findUniqueOrThrow({ where: { id: configId } }))
      .toMatchObject({ imageUrl: uploaded('original').url })
  })

  it.each(['unreadable image', 'failed download'])('keeps an %s queued without creating a configuration', async kind => {
    vi.stubGlobal('fetch', vi.fn(async () => kind === 'failed download'
      ? new Response(png, { status: 500 })
      : new Response(Buffer.from('GIF89a'))))
    const metadata = await prepareUpload({})
    const startedAt = Date.now()
    await expect(completeUpload(metadata, uploaded('rejected'))).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expectQueued('rejected', startedAt)
    expect(await db.configuration.count()).toBe(0)
  })

  it('keeps a crop queued when the configuration is paid before the callback', async () => {
    const configuration = await cropConfiguration('previous')
    const metadata = await prepareUpload({ configId: configuration.id })
    await createOrder({ configurationId: configuration.id, isPaid: true })
    const startedAt = Date.now()
    await expect(completeUpload(metadata, uploaded('late'))).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expectQueued('late', startedAt)
    expect(await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } })).toEqual(configuration)
    expect(await db.uploadedFile.count()).toBe(1)
  })

  it('queues the replaced crop and keeps the new one alive', async () => {
    const configuration = await cropConfiguration('previous')
    const metadata = await prepareUpload({ configId: configuration.id })
    const startedAt = Date.now()
    await completeUpload(metadata, uploaded('next'))
    await expectQueued('previous', startedAt)
    // A file older than the registry inherits the design date, so it does not use up this hour's quota.
    expect((await fileRow('previous')).createdAt).toEqual(configuration.createdAt)
    expect((await fileRow('next')).deleteAfter).toBeNull()
    expect((await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } })).croppedImageUrl)
      .toBe(uploaded('next').url)
  })

  it('leaves a single live crop after simultaneous replacements', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDb()
      const configuration = await cropConfiguration('previous')
      const metadata = await prepareUpload({ configId: configuration.id })
      // Both downloads finish together so that the two saves overlap.
      let release = () => {}
      const bothDownloading = new Promise<void>(resolve => { release = resolve })
      let downloads = 0
      vi.stubGlobal('fetch', vi.fn(async () => {
        if (++downloads === 2) release()
        await bothDownloading
        return new Response(png)
      }))

      await Promise.all([
        completeUpload(metadata, uploaded('first')),
        completeUpload(metadata, uploaded('second')),
      ])

      const live = await db.uploadedFile.findMany({ where: { deleteAfter: null } })
      const { croppedImageUrl } = await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } })
      expect(live.map(row => uploaded(row.key).url)).toEqual([croppedImageUrl])
      expect(await db.uploadedFile.count()).toBe(3)
    }
  })

  it('does not queue the live file when a notification is repeated', async () => {
    const original = await prepareUpload({})
    const { configId } = await completeUpload(original, uploaded('original'))
    await completeUpload(original, uploaded('original'))
    const crop = await prepareUpload({ configId })
    await completeUpload(crop, uploaded('crop'))
    await completeUpload(crop, uploaded('crop'))
    expect((await fileRow('original')).deleteAfter).toBeNull()
    expect((await fileRow('crop')).deleteAfter).toBeNull()

    vi.stubGlobal('fetch', vi.fn(async () => new Response(png, { status: 500 })))
    await expect(completeUpload(crop, uploaded('crop'))).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect((await fileRow('crop')).deleteAfter).toBeNull()
  })

  it.each(['preview', 'development', undefined])('marks the file name outside production (VERCEL_ENV=%s)', async value => {
    vi.stubEnv('VERCEL_ENV', value)
    const file = { name: 'photo.png', type: 'image/png', size: png.length }
    const metadata = await runMiddleware([file])
    expect(Reflect.get(metadata, UTFiles)).toEqual([{ ...file, name: 'nonprod__photo.png' }])
  })

  it('keeps the original file name in production', async () => {
    vi.stubEnv('VERCEL_ENV', 'production')
    const metadata = await runMiddleware([{ name: 'photo.png', type: 'image/png', size: png.length }])
    expect(UTFiles in metadata).toBe(false)
  })

  it('stores the ufsUrl reported by UploadThing', async () => {
    const { key, url: ufsUrl } = uploaded('image-key')
    const oldUrl = `https://utfs.io/f/${key}`
    const { configId } = await imageUploader.onUploadComplete({
      metadata: await prepareUpload({}),
      file: {
        name: 'new.png', type: 'image/png', size: png.length, key, customId: null,
        url: oldUrl, ufsUrl, appUrl: oldUrl, fileHash: 'image-hash',
      },
    })
    expect((await db.configuration.findUniqueOrThrow({ where: { id: configId } })).imageUrl).toBe(ufsUrl)
    expect(fetch).toHaveBeenCalledWith(ufsUrl)
    expect((await fileRow(key)).deleteAfter).toBeNull()
  })
})
