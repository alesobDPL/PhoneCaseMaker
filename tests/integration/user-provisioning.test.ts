import { mockKindeUser } from '../helpers/auth'
import { randomUUID } from 'node:crypto'
import type Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCheckoutSession } from '@/app/[locale]/configure/preview/actions'
import { getAuthStatus } from '@/app/[locale]/auth-callback/Actions'
import { db } from '@/db'
import { ensureSessionUser } from '@/lib/auth/ensure-user'
import { completeUpload, prepareUpload } from '@/lib/configurations/handle-upload'
import { hashOwnerToken } from '@/lib/configurations/owner'
import { newOwnerToken, OWNER_COOKIE } from '@/lib/configurations/owner-cookie'
import { stripe } from '@/lib/stripe'
import { createConfiguration, resetDb } from '../helpers/db'

const cookieStore = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => cookieStore }))

const token = newOwnerToken()
const ownerTokenHash = hashOwnerToken(token)
const uploaded = { key: 'new-key', url: 'https://example.com/new.png' }
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==',
  'base64',
)

function newKindeUser(email: string | null = `${randomUUID()}@example.com`) {
  return { id: `kp_${randomUUID()}`, email }
}

function stripeSession(id: string) {
  return { id, status: 'open', url: `https://checkout.stripe.com/${id}` } as Stripe.Response<Stripe.Checkout.Session>
}

describe('user provisioning for a valid session without a User row', () => {
  beforeEach(async () => {
    await resetDb()
    cookieStore.get.mockReset()
    cookieStore.get.mockImplementation((name: string) =>
      name === OWNER_COOKIE ? { value: token } : { value: 'usd' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(png)))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('ensureSessionUser creates one row, also with simultaneous calls', async () => {
    const user = newKindeUser()
    mockKindeUser(user as { id: string; email: string })
    const results = await Promise.all(Array.from({ length: 8 }, () => ensureSessionUser()))
    expect(results.every(result => result?.id === user.id)).toBe(true)
    expect(await db.user.findMany()).toMatchObject([{ id: user.id, email: user.email }])
  })

  it('ensureSessionUser keeps the existing row untouched', async () => {
    const user = newKindeUser()
    await db.user.create({ data: { id: user.id, email: 'original@example.com' } })
    mockKindeUser(user as { id: string; email: string })
    await ensureSessionUser()
    expect(await db.user.findMany()).toMatchObject([{ id: user.id, email: 'original@example.com' }])
  })

  it('auth callback and later requests share the same single row', async () => {
    const user = newKindeUser()
    mockKindeUser(user as { id: string; email: string })
    await Promise.all([getAuthStatus(), ensureSessionUser(), getAuthStatus()])
    expect(await db.user.count()).toBe(1)
  })

  it('uploads a new image for a new account with simultaneous calls', async () => {
    const user = newKindeUser()
    mockKindeUser(user as { id: string; email: string })
    const metadata = await Promise.all(Array.from({ length: 5 }, () => prepareUpload({})))
    expect(metadata.every(item => item.userId === user.id)).toBe(true)
    const { configId } = await completeUpload(metadata[0], uploaded)
    expect(await db.user.count()).toBe(1)
    expect(await db.configuration.findUniqueOrThrow({ where: { id: configId } }))
      .toMatchObject({ userId: user.id, guestTokenHash: ownerTokenHash })
  })

  it('treats a session without email as anonymous on upload', async () => {
    mockKindeUser(newKindeUser(null) as { id: string; email: string })
    const metadata = await prepareUpload({})
    expect(metadata).toEqual({ configId: null, userId: null, ownerTokenHash })
    const { configId } = await completeUpload(metadata, uploaded)
    expect(await db.configuration.findUniqueOrThrow({ where: { id: configId } }))
      .toMatchObject({ userId: null, guestTokenHash: ownerTokenHash })
    expect(await db.user.count()).toBe(0)
  })

  describe('checkout', () => {
    const sessions = stripe.checkout.sessions
    let created = 0
    beforeEach(() => {
      created = 0
      vi.spyOn(sessions, 'create').mockImplementation(async () => stripeSession(`cs_${++created}`))
      vi.spyOn(sessions, 'retrieve').mockImplementation(async id => stripeSession(id))
      vi.spyOn(sessions, 'expire').mockImplementation(async id => stripeSession(id))
    })

    it('pays with a new account and claims the guest configuration', async () => {
      const user = newKindeUser()
      mockKindeUser(user as { id: string; email: string })
      const configuration = await createConfiguration({ guestTokenHash: ownerTokenHash })
      expect(await createCheckoutSession({ configId: configuration.id, locale: 'es' }))
        .toEqual({ url: 'https://checkout.stripe.com/cs_1' })
      expect(await db.user.count()).toBe(1)
      expect(await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } }))
        .toMatchObject({ userId: user.id })
      expect(await db.order.findMany()).toMatchObject([{ userId: user.id, stripeSessionId: 'cs_1' }])
    })

    it('answers unauthenticated and creates nothing when the token has no email', async () => {
      mockKindeUser(newKindeUser(null) as { id: string; email: string })
      const configuration = await createConfiguration({ guestTokenHash: ownerTokenHash })
      expect(await createCheckoutSession({ configId: configuration.id, locale: 'es' }))
        .toEqual({ error: 'unauthenticated' })
      expect(await db.user.count()).toBe(0)
      expect(await db.order.count()).toBe(0)
      expect(sessions.create).not.toHaveBeenCalled()
    })

    it('leaves one unpaid order and one session for simultaneous payments', async () => {
      mockKindeUser(newKindeUser() as { id: string; email: string })
      const configuration = await createConfiguration({ guestTokenHash: ownerTokenHash })
      const input = { configId: configuration.id, locale: 'es' }
      const results = await Promise.all(Array.from({ length: 4 }, () => createCheckoutSession(input)))
      expect(results.every(result => 'url' in result)).toBe(true)
      expect(await db.user.count()).toBe(1)
      expect(await db.order.count({ where: { configurationId: configuration.id, isPaid: false } })).toBe(1)
      const [order] = await db.order.findMany()
      const urls = new Set(results.map(result => 'url' in result ? result.url : null))
      expect(urls).toEqual(new Set([`https://checkout.stripe.com/${order.stripeSessionId}`]))
    })
  })
})
