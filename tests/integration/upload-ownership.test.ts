import { mockKindeUser } from '../helpers/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db'
import { completeUpload, prepareUpload } from '@/lib/configurations/handle-upload'
import { hashOwnerToken } from '@/lib/configurations/owner'
import { newOwnerToken } from '@/lib/configurations/owner-cookie'
import { createConfiguration, createOrder, createUser, resetDb } from '../helpers/db'

const cookieStore = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => cookieStore }))

const url = 'https://example.com/new.png'
const token = newOwnerToken()
const ownerTokenHash = hashOwnerToken(token)
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==',
  'base64',
)

describe('upload ownership', () => {
  beforeEach(async () => {
    await resetDb()
    mockKindeUser(null)
    cookieStore.get.mockReturnValue({ value: token })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(png)))
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each([true, false])('creates the configuration from callback metadata (signed in=%s)', async signedIn => {
    const user = signedIn ? await createUser() : null
    mockKindeUser(user)
    const metadata = await prepareUpload({})
    expect(metadata).toEqual({ configId: null, userId: user?.id ?? null, ownerTokenHash })
    mockKindeUser(null)
    cookieStore.get.mockReturnValue(undefined)
    const { configId } = await completeUpload(metadata, url)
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
    expect(await completeUpload(metadata, url)).toEqual({ configId: id })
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
    await expect(prepareUpload(input)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(completeUpload(metadata, url)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } })).croppedImageUrl)
      .toBe(configuration.croppedImageUrl)
  })
})
