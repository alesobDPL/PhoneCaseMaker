import { Prisma, PrismaClient } from '@prisma/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILE_GRACE_MS } from '@/config/retention'
import { db } from '@/db'
import { purgeConfigurations } from '@/lib/retention/purge-configurations'
import { purgeOrders } from '@/lib/retention/purge-orders'
import type { StripeSessions } from '@/lib/retention/stripe-guard'
import type { PhaseContext } from '@/lib/retention/types'
import { createConfiguration, createOrder, createUser, resetDb } from '../helpers/db'

const now = new Date()
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000)
const image = (key: string) => `https://utfs.io/f/${key}`
const context = (overrides: Partial<PhaseContext> = {}): PhaseContext =>
  ({ db, now, mode: 'delete', deadline: Date.now() + 60_000, ...overrides })

type FakeStripe = {
  open?: string[]
  complete?: string[]
  status?: string
  onRetrieve?: (id: string) => Promise<unknown>
}

// Stripe simulado: las listas devuelven una sesión por cada id de pedido indicado.
function fakeStripe({ open = [], complete = [], status = 'expired', onRetrieve }: FakeStripe = {}) {
  const list = vi.fn(async (params: { status: string; starting_after?: string; created?: { gte: number } }) => {
    const ids = params.status === 'open' ? open : complete
    const start = params.starting_after ? Number(params.starting_after.split('_')[1]) + 1 : 0
    const data = ids.slice(start, start + 100)
      .map((orderId, index) => ({ id: `cs_${start + index}`, metadata: { orderId } }))
    return { data, has_more: start + data.length < ids.length }
  })
  const retrieve = vi.fn(async (id: string) => {
    await onRetrieve?.(id)
    return { id, status }
  })
  return { list, retrieve, sessions: { list, retrieve } as unknown as StripeSessions }
}

async function purgeRows(overrides: Partial<PhaseContext> = {}, stripe = fakeStripe()) {
  const ctx = context(overrides)
  const orders = await purgeOrders({ ...ctx, sessions: stripe.sessions })
  const configurations = await purgeConfigurations({ ...ctx, clearedOrderIds: orders.clearedOrderIds })
  return { orders, configurations }
}

function oldConfiguration(days: number, overrides: Parameters<typeof createConfiguration>[0] = {}) {
  return createConfiguration({
    createdAt: daysAgo(days + 1),
    updatedAt: daysAgo(days),
    imageUrl: image(`original-${crypto.randomUUID()}`),
    croppedImageUrl: image(`crop-${crypto.randomUUID()}`),
    ...overrides,
  })
}

async function oldOrder(days: number, overrides: Parameters<typeof createOrder>[0] = {}) {
  const configurationId = overrides.configurationId ?? (await oldConfiguration(days)).id
  return createOrder({ configurationId, createdAt: daysAgo(days + 1), updated: daysAgo(days), ...overrides })
}

const address = { name: 'Test', street: 'Street 1', city: 'City', postalCode: '1', country: 'CL' }

async function snapshotRows() {
  return {
    orders: await db.order.findMany({ orderBy: { id: 'asc' } }),
    configurations: await db.configuration.findMany({ orderBy: { id: 'asc' } }),
    files: await db.uploadedFile.findMany({ orderBy: { key: 'asc' } }),
  }
}

// Espera a que alguna consulta quede bloqueada por un candado de PostgreSQL.
async function waitForBlockedQuery() {
  await vi.waitFor(async () => {
    const [{ count }] = await db.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count FROM pg_stat_activity WHERE wait_event_type = 'Lock'`
    expect(Number(count)).toBeGreaterThan(0)
  }, { timeout: 4_000, interval: 20 })
}

// Deja `write` sin confirmar mientras corre `run`, y confirma cuando `run` se bloquea en la fila.
async function whileUncommitted<T>(
  write: (tx: Parameters<Parameters<typeof db.$transaction>[0]>[0]) => Promise<unknown>,
  run: () => Promise<T>,
): Promise<T> {
  let pending!: Promise<T>
  await db.$transaction(async tx => {
    await write(tx)
    pending = run()
    await waitForBlockedQuery()
  }, { timeout: 10_000 })
  return pending
}

describe('retention of orders and configurations', () => {
  let errorLog: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    await resetDb()
    errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => vi.restoreAllMocks())

  it.each([
    ['paid', () => oldOrder(400, { isPaid: true })],
    ['sample', () => oldOrder(400, { isSample: true })],
    ['shipped', () => oldOrder(400, { Status: 'shipped' })],
    ['fulfilled', () => oldOrder(400, { Status: 'fulfilled' })],
    ['with a shipping address', async () =>
      oldOrder(400, { shippingAddressId: (await db.shippingAddress.create({ data: address })).id })],
    ['with a billing address', async () =>
      oldOrder(400, { billingAddressId: (await db.billingAddress.create({ data: address })).id })],
    ['with a sample image', () => oldOrder(400, { imageUrl: '/samples/case-1.jpg' })],
    ['with a sample crop', () => oldOrder(400, { croppedImageUrl: '/samples/case-1.jpg' })],
    ['29 days old', () => oldOrder(29)],
  ])('keeps an order %s and its design', async (_label, seed) => {
    await seed()
    const before = await snapshotRows()

    const result = await purgeRows()

    expect(result.orders).toMatchObject({ eligible: 0, deleted: 0, blocked: 0 })
    expect(result.configurations).toEqual({ eligible: 0, deleted: 0 })
    expect(await snapshotRows()).toEqual(before)
  })

  it.each([
    ['with a sample image', () => oldConfiguration(400, { imageUrl: '/samples/case-1.jpg' })],
    ['with a sample crop', () => oldConfiguration(400, { croppedImageUrl: '/samples/case-1.jpg' })],
    ['29 days old', () => oldConfiguration(29)],
    ['with a paid order', async () => {
      const configuration = await oldConfiguration(400)
      await oldOrder(400, { configurationId: configuration.id, isPaid: true })
    }],
  ])('keeps a design %s', async (_label, seed) => {
    await seed()
    const before = await snapshotRows()

    const result = await purgeRows()

    expect(result.configurations).toEqual({ eligible: 0, deleted: 0 })
    expect(await snapshotRows()).toEqual(before)
  })

  it.each([
    ['with an expired session', 'cs_old'],
    ['without a session and absent from the Stripe lists', null],
  ])('deletes a 31 day old order %s, then its design, and queues their files', async (_label, stripeSessionId) => {
    const order = await oldOrder(31, { stripeSessionId })
    const configuration = await db.configuration.findUniqueOrThrow({ where: { id: order.configurationId } })
    const stripe = fakeStripe()

    const result = await purgeRows({}, stripe)

    expect(result.orders).toEqual({ eligible: 1, deleted: 1, blocked: 0, clearedOrderIds: [order.id] })
    expect(result.configurations).toEqual({ eligible: 1, deleted: 1 })
    expect(await db.order.count()).toBe(0)
    expect(await db.configuration.count()).toBe(0)
    expect(stripe.retrieve).toHaveBeenCalledTimes(stripeSessionId ? 1 : 0)
    const files = await db.uploadedFile.findMany()
    expect(files.map(file => image(file.key)).sort())
      .toEqual([configuration.imageUrl, configuration.croppedImageUrl].sort())
    for (const file of files) {
      expect(file.deleteAfter).toEqual(new Date(now.getTime() + FILE_GRACE_MS))
    }
  })

  it.each([
    ['anonymous', async () => oldConfiguration(31, { guestTokenHash: 'hash' })],
    ['of a signed-in user', async () => oldConfiguration(31, { userId: (await createUser()).id })],
    ['that was never cropped', async () => oldConfiguration(31, { croppedImageUrl: null })],
  ])('deletes a 31 day old design %s without orders', async (_label, seed) => {
    const configuration = await seed()

    const result = await purgeRows()

    expect(result.configurations).toEqual({ eligible: 1, deleted: 1 })
    expect(await db.configuration.count()).toBe(0)
    expect(await db.uploadedFile.count()).toBe(configuration.croppedImageUrl ? 2 : 1)
    expect(await db.uploadedFile.findFirstOrThrow()).toMatchObject({ createdAt: configuration.createdAt })
    expect(await db.user.count()).toBe(configuration.userId ? 1 : 0)
  })

  it('asks Stripe for open sessions and then for those completed since the oldest candidate', async () => {
    const oldest = await oldOrder(90)
    await oldOrder(31)
    const stripe = fakeStripe()

    await purgeRows({}, stripe)

    // Ese orden no deja hueco: una sesión que se completa entre ambas listas aparece en la segunda.
    expect(stripe.list.mock.calls.map(([params]) => params.status)).toEqual(['open', 'complete'])
    expect(stripe.list.mock.calls[1][0].created!.gte).toBeLessThanOrEqual(Math.floor(oldest.createdAt.getTime() / 1000))
  })

  it.each([
    ['its session is open', { status: 'open' }, 'cs_old', 0],
    ['its session is complete', { status: 'complete' }, 'cs_old', 1],
    ['its session has an unknown status', { status: 'other' }, 'cs_old', 0],
    ['retrieve fails', { onRetrieve: async () => { throw new Error('No such session') } }, 'cs_old', 0],
  ] as const)('keeps an order when %s', async (_label, stripe, stripeSessionId, errors) => {
    const order = await oldOrder(31, { stripeSessionId })

    const result = await purgeRows({}, fakeStripe(stripe))

    expect(result.orders).toEqual({ eligible: 1, deleted: 0, blocked: 1, clearedOrderIds: [] })
    expect(result.configurations).toEqual({ eligible: 0, deleted: 0 })
    expect(await db.order.count()).toBe(1)
    expect(await db.uploadedFile.count()).toBe(0)
    expect(errorLog).toHaveBeenCalledTimes(errors)
    if (errors) expect(errorLog).toHaveBeenCalledWith('Paid checkout without a paid order', { orderId: order.id })
  })

  it.each(['open', 'complete'] as const)(
    'keeps an order found only in the %s list by its metadata, with or without a session', async list => {
      const without = await oldOrder(31)
      const replaced = await oldOrder(31, { stripeSessionId: 'cs_replaced' })
      // El id del pedido está en la segunda página de la lista.
      const others = Array.from({ length: 100 }, (_, index) => `other-${index}`)
      const stripe = fakeStripe({ [list]: [...others, without.id, replaced.id] })

      const result = await purgeRows({}, stripe)

      expect(result.orders).toMatchObject({ eligible: 2, deleted: 0, blocked: 2 })
      expect(await db.order.count()).toBe(2)
      expect(stripe.retrieve).not.toHaveBeenCalled()
      expect(errorLog).toHaveBeenCalledTimes(list === 'complete' ? 2 : 0)
    },
  )

  it.each(['open', 'complete'])('deletes no order when the %s list fails, but still deletes designs', async status => {
    await oldOrder(31)
    await oldConfiguration(31)
    const stripe = fakeStripe()
    const list = stripe.list.getMockImplementation()!
    stripe.list.mockImplementation(async params => {
      if (params.status === status) throw new Error('Stripe unavailable')
      return list(params)
    })

    const result = await purgeRows({}, stripe)

    expect(result.orders).toEqual(
      { eligible: 0, deleted: 0, blocked: 0, clearedOrderIds: [], errorCode: 'stripe_unavailable' })
    expect(result.configurations).toEqual({ eligible: 1, deleted: 1 })
    expect(await db.order.count()).toBe(1)
  })

  it('deletes no order when a list claims more pages but returns nothing', async () => {
    await oldOrder(31)
    const stripe = fakeStripe()
    stripe.list.mockResolvedValue({ data: [], has_more: true })

    const result = await purgeRows({}, stripe)

    expect(result.orders.errorCode).toBe('stripe_unavailable')
    expect(await db.order.count()).toBe(1)
  })

  it.each([
    [2_000, undefined, 0],
    [2_001, 'stripe_too_many_sessions', 1],
  ])('handles a list of %i sessions', async (sessions, errorCode, remaining) => {
    await oldOrder(31)
    const stripe = fakeStripe({ complete: Array.from({ length: sessions }, (_, index) => `other-${index}`) })

    const result = await purgeRows({}, stripe)

    expect(result.orders.errorCode).toBe(errorCode)
    expect(await db.order.count()).toBe(remaining)
  })

  it.each([
    ['pays', { isPaid: true }],
    ['renews', { updated: new Date() }],
  ])('keeps an order that someone %s while Stripe is consulted', async (_label, data) => {
    const order = await oldOrder(31, { stripeSessionId: 'cs_old' })
    const stripe = fakeStripe({ onRetrieve: () => db.order.update({ where: { id: order.id }, data }) })

    const result = await purgeRows({}, stripe)

    expect(result.orders).toEqual({ eligible: 1, deleted: 0, blocked: 0, clearedOrderIds: [] })
    expect(await db.order.count()).toBe(1)
    expect(await db.configuration.count()).toBe(1)
    expect(await db.uploadedFile.count()).toBe(0)
  })

  it.each([
    ['pays', { isPaid: true }],
    ['renews', { updated: new Date() }],
  ])('keeps an order when someone %s it and commits during the delete itself', async (_label, data) => {
    const order = await oldOrder(31)

    const result = await whileUncommitted(
      tx => tx.order.update({ where: { id: order.id }, data }),
      () => purgeOrders({ ...context(), sessions: fakeStripe().sessions }),
    )

    expect(result).toEqual({ eligible: 1, deleted: 0, blocked: 0, clearedOrderIds: [] })
    expect(await db.order.count()).toBe(1)
    expect(await db.uploadedFile.count()).toBe(0)
  })

  it('keeps a design renewed and committed during the delete itself', async () => {
    const configuration = await oldConfiguration(31)

    const result = await whileUncommitted(
      tx => tx.configuration.update({ where: { id: configuration.id }, data: { updatedAt: new Date() } }),
      () => purgeConfigurations({ ...context(), clearedOrderIds: [] }),
    )

    expect(result).toEqual({ eligible: 1, deleted: 0 })
    expect(await db.configuration.count()).toBe(1)
    expect(await db.uploadedFile.count()).toBe(0)
  })

  it('repeats every condition in the delete statements', async () => {
    await oldOrder(31)
    const logged = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
    const statements: string[] = []
    logged.$on('query', ({ query }: Prisma.QueryEvent) => statements.push(query))

    try {
      await purgeRows({ db: logged })
    } finally {
      await logged.$disconnect()
    }

    const deletion = (table: string) =>
      statements.find(query => query.startsWith(`DELETE FROM "public"."${table}"`)) ?? ''
    for (const column of [
      'isPaid', 'isSample', 'Status', 'shippingAddressId', 'billingAddressId', 'updated', 'imageUrl', 'croppedImageUrl',
    ]) expect(deletion('Order')).toContain(`"public"."Order"."${column}"`)
    for (const column of ['updatedAt', 'imageUrl', 'croppedImageUrl']) {
      expect(deletion('Configuration')).toContain(`"public"."Configuration"."${column}"`)
    }
    // La condición «sin pedidos» va como subconsulta en la misma sentencia.
    expect(deletion('Configuration')).toContain('FROM "public"."Order"')
  })

  async function manyOrders(total: number) {
    const user = await createUser()
    const configuration = await oldConfiguration(400)
    await db.order.createMany({
      data: Array.from({ length: total }, (_, index) => ({
        id: `order-${String(index).padStart(3, '0')}`,
        userId: user.id,
        configurationId: configuration.id,
        amountCents: 100,
        createdAt: daysAgo(200),
        // Varios pedidos comparten fecha para cubrir el desempate por id entre páginas.
        updated: daysAgo(100 - Math.floor(index / 3)),
      })),
    })
    return (await db.order.findMany({ orderBy: [{ updated: 'asc' }, { id: 'asc' }] })).map(order => order.id)
  }

  it('reaches the order behind 100 protected ones', async () => {
    const ids = await manyOrders(101)

    const result = await purgeRows({}, fakeStripe({ open: ids.slice(0, 100) }))

    expect(result.orders).toEqual({ eligible: 101, deleted: 1, blocked: 100, clearedOrderIds: [ids[100]] })
    expect(await db.order.count()).toBe(100)
    expect(result.configurations).toEqual({ eligible: 0, deleted: 0 })
  })

  it.each(['delete', 'dry-run'] as const)('stops after 100 orders (%s)', async mode => {
    const ids = await manyOrders(102)

    const result = await purgeRows({ mode })

    expect(result.orders.clearedOrderIds).toEqual(ids.slice(0, 100))
    expect(result.orders.deleted).toBe(mode === 'delete' ? 100 : 0)
    expect(await db.order.count()).toBe(mode === 'delete' ? 2 : 102)
  })

  it('stops after 100 designs, oldest first', async () => {
    await db.configuration.createMany({
      data: Array.from({ length: 101 }, (_, index) => ({
        width: 1, height: 1, imageUrl: image(`many-${index}`), updatedAt: daysAgo(31 + index),
      })),
    })

    const result = await purgeRows()

    expect(result.configurations).toEqual({ eligible: 100, deleted: 100 })
    expect(await db.configuration.findMany()).toMatchObject([{ imageUrl: image('many-0') }])
  })

  it('changes nothing in simulation and counts what the real run does', async () => {
    await oldOrder(31, { stripeSessionId: 'cs_old' })
    const protectedOrder = await oldOrder(31)
    await oldOrder(400, { isPaid: true })
    await oldOrder(29)
    await oldConfiguration(31)
    // Un diseño con dos pedidos: uno se borraría y el otro está protegido, así que se conserva.
    const shared = await oldConfiguration(31)
    await oldOrder(31, { configurationId: shared.id })
    const sharedProtected = await oldOrder(31, { configurationId: shared.id })
    const stripe = () => fakeStripe({ open: [protectedOrder.id, sharedProtected.id] })
    const before = await snapshotRows()

    const simulated = await purgeRows({ mode: 'dry-run' }, stripe())

    expect(await snapshotRows()).toEqual(before)
    expect(simulated.orders).toMatchObject({ eligible: 4, deleted: 0, blocked: 2 })
    expect(simulated.orders.clearedOrderIds).toHaveLength(2)
    expect(simulated.configurations).toEqual({ eligible: 2, deleted: 0 })

    const real = await purgeRows({}, stripe())

    expect(real.orders).toEqual({ ...simulated.orders, deleted: 2 })
    expect(real.configurations).toEqual({ eligible: 2, deleted: 2 })
    expect(await db.order.count()).toBe(before.orders.length - 2)
    expect(await db.configuration.count()).toBe(before.configurations.length - 2)
  })

  it('deletes nothing once the deadline has passed', async () => {
    await oldOrder(31)
    await oldConfiguration(31)
    const before = await snapshotRows()

    const result = await purgeRows({ deadline: Date.now() - 1 })

    expect(result.orders).toEqual(
      { eligible: 0, deleted: 0, blocked: 0, clearedOrderIds: [], errorCode: 'budget_exhausted' })
    expect(result.configurations).toEqual({ eligible: 0, deleted: 0, errorCode: 'budget_exhausted' })
    expect(await snapshotRows()).toEqual(before)
  })

  // Adelanta el reloj más allá del plazo de `context()`.
  const expireDeadline = () => vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000)

  // Cliente que ejecuta `hook` antes y después de cada `deleteMany` del modelo, con el número de llamada.
  function deletingDb(
    model: 'Order' | 'Configuration',
    { before, after }: { before?: (call: number) => void; after?: (call: number) => void },
  ) {
    let calls = 0
    return db.$extends({
      query: {
        $allModels: {
          async deleteMany({ model: queried, args, query }) {
            if (queried !== model) return query(args)
            const call = ++calls
            before?.(call)
            const result = await query(args)
            after?.(call)
            return result
          },
        },
      },
    }) as unknown as PrismaClient
  }

  const failSecond = (call: number) => {
    if (call === 2) throw new Error('database unavailable')
  }

  const twoOrders = async () => [await oldOrder(40), await oldOrder(31)]
  const twoDesigns = async () => {
    await oldConfiguration(40)
    await oldConfiguration(31)
  }

  it('reports the deadline expiring after the first order', async () => {
    const [first] = await twoOrders()

    const result = await purgeOrders({
      ...context(), db: deletingDb('Order', { after: expireDeadline }), sessions: fakeStripe().sessions,
    })

    expect(result).toEqual(
      { eligible: 1, deleted: 1, blocked: 0, clearedOrderIds: [first.id], errorCode: 'budget_exhausted' })
    expect(await db.order.count()).toBe(1)
  })

  it('reports the deadline expiring after the first design', async () => {
    await twoDesigns()

    const result = await purgeConfigurations({
      ...context(), db: deletingDb('Configuration', { after: expireDeadline }), clearedOrderIds: [],
    })

    expect(result).toEqual({ eligible: 1, deleted: 1, errorCode: 'budget_exhausted' })
    expect(await db.configuration.count()).toBe(1)
  })

  it('reports nothing when the run maximum is reached as the deadline expires', async () => {
    const ids = await manyOrders(102)
    const after = (call: number) => {
      if (call === 100) expireDeadline()
    }

    const result = await purgeOrders({
      ...context(), db: deletingDb('Order', { after }), sessions: fakeStripe().sessions,
    })

    expect(result).toEqual({ eligible: 100, deleted: 100, blocked: 0, clearedOrderIds: ids.slice(0, 100) })
  })

  it('keeps the counts and cleared ids when the second order throws', async () => {
    const [first] = await twoOrders()

    const result = await purgeOrders({
      ...context(), db: deletingDb('Order', { before: failSecond }), sessions: fakeStripe().sessions,
    })

    expect(result).toEqual(
      { eligible: 2, deleted: 1, blocked: 0, clearedOrderIds: [first.id], errorCode: 'unexpected' })
    expect(await db.order.count()).toBe(1)
  })

  it('keeps the counts when the second design throws', async () => {
    await twoDesigns()

    const result = await purgeConfigurations({
      ...context(), db: deletingDb('Configuration', { before: failSecond }), clearedOrderIds: [],
    })

    expect(result).toEqual({ eligible: 2, deleted: 1, errorCode: 'unexpected' })
    expect(await db.configuration.count()).toBe(1)
  })
})
