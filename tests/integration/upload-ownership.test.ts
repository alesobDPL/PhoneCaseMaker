import { mockKindeUser } from '../helpers/auth'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ourFileRouter } from '@/app/api/uploadthing/core'
import { db } from '@/db'
import { completeUpload, prepareUpload } from '@/lib/configurations/handle-upload'
import { hashOwnerToken } from '@/lib/configurations/owner'
import { newOwnerToken } from '@/lib/configurations/owner-cookie'
import { createConfiguration, createOrder, createUser, resetDb } from '../helpers/db'

const cookieStore = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => cookieStore }))

const url = 'https://example.com/new.png'
const uploaded = { key: 'new-key', url }
const token = newOwnerToken()
const ownerTokenHash = hashOwnerToken(token)
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==',
  'base64',
)

const file = { name: 'new.png', type: 'image/png', size: png.length }
const { imageUploader } = ourFileRouter
function runMiddleware(input: { configId?: string }, files = [file]) {
  return imageUploader.middleware({
    req: new NextRequest('https://example.com/api/uploadthing'), res: undefined, event: undefined, input, files,
  })
}

describe('upload ownership', () => {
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

  it('allows only PNG, JPEG and WebP up to 4 MB each', () => {
    const limit = { maxFileSize: '4MB', maxFileCount: 1 }
    expect(imageUploader.routerConfig).toEqual({
      'image/png': limit, 'image/jpeg': limit, 'image/webp': limit,
    })
  })

  it('rejects two different MIME types in the same upload', async () => {
    await expect(runMiddleware({}, [file, { ...file, type: 'image/jpeg', name: 'new.jpg' }]))
      .rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it.each(['oversized', 'unreadable'])('rejects an %s image before creating a configuration', async kind => {
    const data = kind === 'oversized' ? Buffer.from(png) : Buffer.from('GIF89a')
    if (kind === 'oversized') data.writeUInt32BE(10001, 16)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(data)))
    const metadata = await prepareUpload({})
    await expect(completeUpload(metadata, uploaded)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(await db.configuration.count()).toBe(0)
  })

  it.each(['http error', 'network error'])('rejects a failed download (%s) without creating a configuration', async kind => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (kind === 'network error') throw new TypeError('fetch failed')
      return new Response(png, { status: 500 })
    }))
    const metadata = await prepareUpload({})
    await expect(completeUpload(metadata, uploaded)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(await db.configuration.count()).toBe(0)
  })

  it.each([true, false])('creates the configuration from callback metadata (signed in=%s)', async signedIn => {
    const user = signedIn ? await createUser() : null
    mockKindeUser(user)
    // Outside production the middleware also renames the files (see upload-files.test.ts).
    vi.stubEnv('VERCEL_ENV', 'production')
    const metadata = await runMiddleware({})
    expect(metadata).toEqual({ configId: null, userId: user?.id ?? null, ownerTokenHash })
    mockKindeUser(null)
    cookieStore.get.mockReturnValue(undefined)
    const { configId } = await imageUploader.onUploadComplete({
      metadata,
      file: { ...file, key: 'image-key', customId: null, url, ufsUrl: url, appUrl: url, fileHash: 'image-hash' },
    })
    expect(await db.configuration.findUniqueOrThrow({ where: { id: configId } }))
      .toMatchObject({ userId: user?.id ?? null, guestTokenHash: ownerTokenHash, imageUrl: url, width: 1, height: 1 })
  })

  it.each([undefined, 'invalid'])('requires a valid cookie to create, even with a session (%#)', async value => {
    mockKindeUser(await createUser())
    cookieStore.get.mockReturnValue(value ? { value } : undefined)
    await expect(prepareUpload({})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('replaces an owned crop using metadata alone', async () => {
    const { id } = await createConfiguration({ guestTokenHash: ownerTokenHash })
    const metadata = await prepareUpload({ configId: id })
    cookieStore.get.mockReturnValue(undefined)
    expect(await completeUpload(metadata, uploaded)).toEqual({ configId: id })
    expect((await db.configuration.findUniqueOrThrow({ where: { id } })).croppedImageUrl).toBe(url)
  })

  it.each(['claimed by another user', 'paid'])('rechecks access after upload when %s', async change => {
    const configuration = await createConfiguration({ guestTokenHash: ownerTokenHash })
    const user = await createUser()
    mockKindeUser(user)
    const input = { configId: configuration.id }
    const metadata = await prepareUpload(input)
    if (change === 'paid') {
      await createOrder({ configurationId: configuration.id, isPaid: true })
    } else {
      const other = await createUser()
      await db.configuration.update({ where: { id: configuration.id }, data: { userId: other.id } })
    }
    await expect(runMiddleware(input)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(completeUpload(metadata, uploaded)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } })).croppedImageUrl)
      .toBe(configuration.croppedImageUrl)
  })
})
