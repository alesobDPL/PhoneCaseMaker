import { mockKindeUser } from '../helpers/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'
import { createCheckoutSession } from '@/app/[locale]/configure/preview/actions'
import { db } from '@/db'
import { stripe } from '@/lib/stripe'
import { createConfiguration, createUser, resetDb } from '../helpers/db'

const cookieStore = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => cookieStore }))

function session(id: string, status: Stripe.Checkout.Session.Status = 'open') {
  return { id, status, url: `https://checkout.stripe.com/${id}` } as Stripe.Response<Stripe.Checkout.Session>
}

async function checkoutInput() {
  const user = await createUser()
  mockKindeUser(user)
  const configuration = await createConfiguration({ userId: user.id })
  return { configId: configuration.id, locale: 'es' }
}

describe('stored Stripe checkout session', () => {
  const sessions = stripe.checkout.sessions
  beforeEach(async () => {
    await resetDb()
    cookieStore.get.mockReset()
    cookieStore.get.mockReturnValue({ value: 'usd' })
    vi.spyOn(sessions, 'create').mockResolvedValueOnce(session('cs_A')).mockResolvedValue(session('cs_B'))
    vi.spyOn(sessions, 'retrieve').mockImplementation(async id => session(id))
    vi.spyOn(sessions, 'expire').mockImplementation(async id => session(id, 'expired'))
  })
  afterEach(() => vi.restoreAllMocks())

  it('uses one open session for two payment attempts on the same order', async () => {
    const input = await checkoutInput()
    const first = await createCheckoutSession(input)
    expect(first).toEqual({ url: session('cs_A').url })
    expect(await createCheckoutSession(input)).toEqual(first)
    expect(sessions.create).toHaveBeenCalledTimes(1)
    expect(sessions.retrieve).toHaveBeenCalledWith('cs_A')
    expect(await db.order.findMany()).toMatchObject([{ stripeSessionId: 'cs_A' }])
  })

  it.each(['expired', 'complete', 'unavailable'] as const)('replaces a session that is %s', async status => {
    const input = await checkoutInput()
    await createCheckoutSession(input)
    if (status === 'unavailable') {
      vi.mocked(sessions.retrieve).mockRejectedValueOnce(new Error('Stripe unavailable'))
    } else {
      vi.mocked(sessions.retrieve).mockResolvedValueOnce(session('cs_A', status))
    }

    expect(await createCheckoutSession(input)).toEqual({ url: session('cs_B').url })
    expect(sessions.retrieve).toHaveBeenCalledWith('cs_A')
    expect(sessions.create).toHaveBeenCalledTimes(2)
    expect(await db.order.findMany()).toMatchObject([{ stripeSessionId: 'cs_B' }])
  })

  it('expires the losing session and returns the stored winner after concurrent checkout', async () => {
    const input = await checkoutInput()
    vi.mocked(sessions.create).mockReset().mockImplementationOnce(async () => {
      const order = await db.order.findFirstOrThrow()
      await db.order.update({ where: { id: order.id }, data: { stripeSessionId: 'cs_winner' } })
      return session('cs_loser')
    })

    expect(await createCheckoutSession(input)).toEqual({ url: session('cs_winner').url })
    expect(sessions.expire).toHaveBeenCalledWith('cs_loser')
    expect(sessions.retrieve).toHaveBeenCalledWith('cs_winner')
    expect(await db.order.findMany()).toMatchObject([{ stripeSessionId: 'cs_winner' }])
  })

  it.each(['success', 'failure'])('attempts to expire the old currency session (%s)', async outcome => {
    const input = await checkoutInput()
    await createCheckoutSession(input)
    cookieStore.get.mockReturnValue({ value: 'eur' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    if (outcome === 'failure') vi.mocked(sessions.expire).mockRejectedValueOnce(new Error('Stripe unavailable'))

    expect(await createCheckoutSession(input)).toEqual({ url: session('cs_B').url })
    expect(sessions.expire).toHaveBeenCalledExactlyOnceWith('cs_A')
    if (outcome === 'failure') expect(warn).toHaveBeenCalledTimes(1)
    expect(await db.order.count()).toBe(2)
  })

  it('leaves one open session after USD, EUR and back to USD', async () => {
    const open = new Set<string>()
    let created = 0
    vi.mocked(sessions.create).mockReset().mockImplementation(async () => {
      const id = `cs_${++created}`
      open.add(id)
      return session(id)
    })
    vi.mocked(sessions.retrieve).mockImplementation(async id => session(id, open.has(id) ? 'open' : 'expired'))
    vi.mocked(sessions.expire).mockImplementation(async id => {
      open.delete(id)
      return session(id, 'expired')
    })
    const input = await checkoutInput()

    await createCheckoutSession(input)
    cookieStore.get.mockReturnValue({ value: 'eur' })
    await createCheckoutSession(input)
    cookieStore.get.mockReturnValue({ value: 'usd' })
    const last = await createCheckoutSession(input)

    expect(open.size).toBe(1)
    expect('url' in last && last.url.endsWith([...open][0])).toBe(true)
    expect(await db.order.count()).toBe(2)
  })

  it('expires the other currency session even when the stored session is still open', async () => {
    const input = await checkoutInput()
    await createCheckoutSession(input)
    cookieStore.get.mockReturnValue({ value: 'eur' })
    await createCheckoutSession(input)
    vi.mocked(sessions.expire).mockClear()
    cookieStore.get.mockReturnValue({ value: 'usd' })
    vi.mocked(sessions.retrieve).mockImplementation(async id => session(id))

    expect(await createCheckoutSession(input)).toEqual({ url: session('cs_A').url })
    expect(sessions.expire).toHaveBeenCalledExactlyOnceWith('cs_B')
  })
})
