import { mockKindeUser } from '../helpers/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'
import { createCheckoutSession } from '@/app/[locale]/configure/preview/actions'
import { db } from '@/db'
import { purgeConfigurations } from '@/lib/retention/purge-configurations'
import { purgeOrders } from '@/lib/retention/purge-orders'
import type { StripeSessions } from '@/lib/retention/stripe-guard'
import { stripe } from '@/lib/stripe'
import { createConfiguration, createOrder, createUser, resetDb } from '../helpers/db'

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

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000)

async function abandonedDesign() {
  const user = await createUser()
  mockKindeUser(user)
  const configuration = await createConfiguration({ userId: user.id, updatedAt: daysAgo(31) })
  return { user, configuration, input: { configId: configuration.id, locale: 'es' } }
}

// Ejecuta el borrado real con un Stripe que no protege nada: solo las fechas pueden salvar las filas.
async function purgeRows() {
  const sessions = {
    list: async () => ({ data: [], has_more: false }),
    retrieve: async () => ({ status: 'expired' }),
  } as unknown as StripeSessions
  const ctx = { db, now: new Date(), mode: 'delete' as const, deadline: Date.now() + 60_000 }
  const orders = await purgeOrders({ ...ctx, sessions })
  const configurations = await purgeConfigurations({ ...ctx, clearedOrderIds: orders.clearedOrderIds })
  return { orders: orders.deleted, configurations: configurations.deleted }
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

  it('renews a 31 day old design and its reused order so the purge keeps both', async () => {
    const { user, configuration, input } = await abandonedDesign()
    const order = await createOrder({
      userId: user.id, configurationId: configuration.id, stripeSessionId: 'cs_A', updated: daysAgo(31),
    })

    // La sesión guardada sigue abierta: nada más vuelve a escribir en el pedido.
    expect(await createCheckoutSession(input)).toEqual({ url: session('cs_A').url })

    expect(sessions.create).not.toHaveBeenCalled()
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).updated > daysAgo(1)).toBe(true)
    expect((await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } })).updatedAt > daysAgo(1))
      .toBe(true)
    expect(await purgeRows()).toEqual({ orders: 0, configurations: 0 })
  })

  it('renews a 31 day old design without orders even if Stripe then fails', async () => {
    const { configuration, input } = await abandonedDesign()
    vi.mocked(sessions.create).mockReset().mockRejectedValue(new Error('Stripe unavailable'))

    expect(await createCheckoutSession(input)).toEqual({ error: 'stripe_error' })

    expect((await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } })).updatedAt > daysAgo(1))
      .toBe(true)
  })

  it('returns not_found when the design is deleted right after being read', async () => {
    const { configuration, input } = await abandonedDesign()
    const findUnique = db.configuration.findUnique.bind(db.configuration)
    vi.spyOn(db.configuration, 'findUnique').mockImplementationOnce((async (args: Parameters<typeof findUnique>[0]) => {
      const found = await findUnique(args)
      await db.configuration.delete({ where: { id: configuration.id } })
      return found
    }) as unknown as typeof db.configuration.findUnique)

    expect(await createCheckoutSession(input)).toEqual({ error: 'not_found' })

    expect(await db.order.count()).toBe(0)
    expect(sessions.create).not.toHaveBeenCalled()
  })

  it('creates a new order when the purge deletes the reused one first', async () => {
    const { user, configuration, input } = await abandonedDesign()
    const old = await createOrder({ userId: user.id, configurationId: configuration.id, updated: daysAgo(31) })
    let checkout!: ReturnType<typeof createCheckoutSession>

    // El borrado queda sin confirmar hasta que el pago se bloquea en esa misma fila.
    await db.$transaction(async tx => {
      await tx.order.delete({ where: { id: old.id } })
      checkout = createCheckoutSession(input)
      await vi.waitFor(async () => {
        const [{ count }] = await db.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) AS count FROM pg_stat_activity WHERE wait_event_type = 'Lock'`
        expect(Number(count)).toBeGreaterThan(0)
      }, { timeout: 4_000, interval: 20 })
    }, { timeout: 10_000 })

    expect(await checkout).toEqual({ url: session('cs_A').url })
    const orders = await db.order.findMany()
    expect(orders).toMatchObject([{ stripeSessionId: 'cs_A' }])
    expect(orders[0].id).not.toBe(old.id)
  })
})
