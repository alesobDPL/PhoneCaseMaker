import { mockKindeUser } from '../helpers/auth'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createOrder, createUser, resetDb } from '../helpers/db'
import { db } from '@/db'
import { getDashboardData } from '@/app/[locale]/dashboard/queries'
import { updateOrderStatus } from '@/app/[locale]/dashboard/actions'
import type { AuthzEnv } from '@/lib/authz'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const demoEnv: AuthzEnv = { adminEmail: 'admin@example.com', demoMode: true }

beforeEach(async () => {
  await resetDb()
  mockKindeUser(null)
  vi.stubEnv('ADMIN_USER_ID', undefined)
  vi.stubEnv('ADMIN_EMAIL', demoEnv.adminEmail)
  vi.stubEnv('DEMO_MODE', 'true')
})

afterEach(() => {
  mockKindeUser(null)
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

afterAll(async () => { await db.$disconnect() })

it('demo visitor sees samples and own paid orders only', async () => {
  const visitor = await createUser()
  const own = await createOrder({ userId: visitor.id, isPaid: true, Status: 'shipped' })
  const sample = await createOrder({ isSample: true, isPaid: true, Status: 'fulfilled' })
  await createOrder({ userId: visitor.id, isPaid: false })
  await createOrder({ isPaid: true })
  await createOrder({ isSample: true, isPaid: false })

  const data = await getDashboardData(visitor, demoEnv)
  expect(data.orders.map(order => order.id).sort()).toEqual([own.id, sample.id].sort())
  expect(data.orders.find(order => order.id === own.id)).toMatchObject({
    canUpdate: false, user: { email: visitor.email }, configuration: { model: 'iphone15' },
  })
  expect(data.orders.find(order => order.id === sample.id)?.canUpdate).toBe(false)
  expect(data.revenue7dCents).toBe(own.amountCents + sample.amountCents)
  expect(data.revenue30dCents).toBe(own.amountCents + sample.amountCents)
  expect(data.countsByStatus).toEqual({ awaiting_shipment: 0, shipped: 1, fulfilled: 1 })
})

it("demo visitor cannot update a sample or another user's order", async () => {
  const visitor = await createUser()
  mockKindeUser(visitor)
  const sample = await createOrder({ userId: visitor.id, isSample: true, isPaid: true })
  const other = await createOrder({ isPaid: true })
  for (const order of [sample, other]) {
    await expect(updateOrderStatus({ orderId: order.id, status: 'shipped' })).rejects.toThrow()
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ Status: 'awaiting_shipment' })
  }
})

it('demo visitor cannot update their own paid order', async () => {
  const visitor = await createUser()
  mockKindeUser(visitor)
  const order = await createOrder({ userId: visitor.id, isPaid: true })
  await expect(updateOrderStatus({ orderId: order.id, status: 'shipped' })).rejects.toThrow('Unauthorized')
  expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ Status: 'awaiting_shipment' })
})

it('admin sees paid orders and updates only paid non-sample orders', async () => {
  const admin = await createUser(demoEnv.adminEmail)
  mockKindeUser(admin)
  vi.stubEnv('ADMIN_USER_ID', admin.id)
  vi.stubEnv('DEMO_MODE', 'false')
  const own = await createOrder({ userId: admin.id, isPaid: true })
  const other = await createOrder({ isPaid: true })
  const sample = await createOrder({ isPaid: true, isSample: true })
  const unpaid = await createOrder({ isPaid: false })
  const data = await getDashboardData(admin, { ...demoEnv, adminUserId: admin.id, demoMode: false })
  expect(data.orders.map(order => order.id).sort()).toEqual([own.id, other.id, sample.id].sort())
  expect(data.orders.filter(order => order.canUpdate).map(order => order.id).sort()).toEqual([own.id, other.id].sort())
  for (const order of [own, other]) {
    await updateOrderStatus({ orderId: order.id, status: 'fulfilled' })
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ Status: 'fulfilled' })
  }
  for (const order of [unpaid, sample]) {
    await expect(updateOrderStatus({ orderId: order.id, status: 'shipped' })).rejects.toThrow('Unauthorized')
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ Status: 'awaiting_shipment' })
  }
})

it('non-admin without demo mode is rejected', async () => {
  const visitor = await createUser()
  const order = await createOrder({ userId: visitor.id, isPaid: true })
  mockKindeUser(visitor)
  vi.stubEnv('DEMO_MODE', 'false')
  await expect(getDashboardData(visitor, { ...demoEnv, demoMode: false })).rejects.toThrow('Unauthorized')
  await expect(updateOrderStatus({ orderId: order.id, status: 'shipped' })).rejects.toThrow('Unauthorized')
  expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ Status: 'awaiting_shipment' })
})

it('revenue counts only paid orders in the window', async () => {
  const admin = await createUser(demoEnv.adminEmail)
  const now = new Date('2026-11-23T12:00:00Z')
  vi.spyOn(Date, 'now').mockReturnValue(now.getTime())
  const day = 24 * 60 * 60 * 1000
  const fixtures = [
    { age: 0, amountCents: 1400, isPaid: true, Status: 'awaiting_shipment' as const },
    { age: 7 * day, amountCents: 1900, isPaid: true, Status: 'shipped' as const },
    { age: 7 * day + 1, amountCents: 1700, isPaid: true, Status: 'fulfilled' as const },
    { age: 30 * day, amountCents: 2200, isPaid: true, Status: 'fulfilled' as const },
    { age: 30 * day + 1, amountCents: 1400, isPaid: true, Status: 'fulfilled' as const },
    { age: 2 * day, amountCents: 9900, isPaid: false, Status: 'awaiting_shipment' as const },
  ]
  for (const { age, ...order } of fixtures) {
    await createOrder({ ...order, createdAt: new Date(now.getTime() - age) })
  }
  const data = await getDashboardData(admin, { ...demoEnv, adminUserId: admin.id })
  expect(data.revenue7dCents).toBe(3300)
  expect(data.revenue30dCents).toBe(7200)
  expect(data.revenue7dByCurrency).toEqual({ usd: 3300 })
  expect(data.revenue30dByCurrency).toEqual({ usd: 7200 })
  expect(data.orders).toHaveLength(5)
  expect(data.countsByStatus).toEqual({ awaiting_shipment: 1, shipped: 1, fulfilled: 3 })
})

it('separates paid revenue by currency in each window and keeps the USD totals', async () => {
  const admin = await createUser(demoEnv.adminEmail)
  const now = new Date('2026-11-23T12:00:00Z').getTime()
  vi.spyOn(Date, 'now').mockReturnValue(now)
  const day = 24 * 60 * 60 * 1000
  const recent = new Date(now - day)

  await createOrder({ isPaid: true, currency: 'usd', amountCents: 1400, createdAt: recent })
  await createOrder({ isPaid: true, currency: 'eur', amountCents: 1300, createdAt: recent })
  await createOrder({ isPaid: true, currency: 'clp', amountCents: 13990, createdAt: recent })
  await createOrder({ isPaid: true, currency: 'eur', amountCents: 500, createdAt: new Date(now - 8 * day) })

  const data = await getDashboardData(admin, { ...demoEnv, adminUserId: admin.id })
  expect(data.revenue7dByCurrency).toEqual({ usd: 1400, eur: 1300, clp: 13990 })
  expect(data.revenue30dByCurrency).toEqual({ usd: 1400, eur: 1800, clp: 13990 })
  expect(data.revenue7dCents).toBe(1400)
  expect(data.revenue30dCents).toBe(1400)
})

const dayMs = 24 * 60 * 60 * 1000

it('shifts sample dates on read so old demo seeds still show revenue', async () => {
  const admin = await createUser(demoEnv.adminEmail)
  const now = new Date('2026-11-23T12:00:00Z').getTime()
  vi.spyOn(Date, 'now').mockReturnValue(now)
  // Seeded 60 days ago: newest sample was 1 day old at seed time.
  await createOrder({ isSample: true, isPaid: true, amountCents: 1400, createdAt: new Date(now - 61 * dayMs) })
  await createOrder({ isSample: true, isPaid: true, amountCents: 1900, createdAt: new Date(now - 66 * dayMs) })
  await createOrder({ isSample: true, isPaid: true, amountCents: 2200, createdAt: new Date(now - 89 * dayMs) })

  const data = await getDashboardData(admin, { ...demoEnv, adminUserId: admin.id })
  expect(data.revenue7dCents).toBe(1400 + 1900)
  expect(data.revenue30dCents).toBe(1400 + 1900 + 2200)
  expect(data.orders).toHaveLength(3)
  // Newest sample is shown as "now"; relative gaps are kept.
  expect(data.orders.map(order => order.createdAt.getTime())).toEqual([now, now - 5 * dayMs, now - 28 * dayMs])
})

it('never shifts real orders and does not write to the database when reading', async () => {
  const admin = await createUser(demoEnv.adminEmail)
  const now = new Date('2026-11-23T12:00:00Z').getTime()
  vi.spyOn(Date, 'now').mockReturnValue(now)
  const oldReal = await createOrder({ isPaid: true, amountCents: 5000, createdAt: new Date(now - 60 * dayMs) })
  await createOrder({ isSample: true, isPaid: true, amountCents: 1400, createdAt: new Date(now - 61 * dayMs) })
  const before = await db.order.findMany({ orderBy: { id: 'asc' } })

  const data = await getDashboardData(admin, { ...demoEnv, adminUserId: admin.id })
  expect(data.revenue30dCents).toBe(1400)
  expect(data.orders.find(order => order.id === oldReal.id)?.createdAt.getTime()).toBe(now - 60 * dayMs)
  expect(await db.order.findMany({ orderBy: { id: 'asc' } })).toEqual(before)
})

it('does not shift sample dates into the past when the newest sample is in the future', async () => {
  const admin = await createUser(demoEnv.adminEmail)
  const now = new Date('2026-11-23T12:00:00Z').getTime()
  vi.spyOn(Date, 'now').mockReturnValue(now)
  const sample = await createOrder({ isSample: true, isPaid: true, amountCents: 1400, createdAt: new Date(now + dayMs) })
  const data = await getDashboardData(admin, { ...demoEnv, adminUserId: admin.id })
  expect(data.orders.find(order => order.id === sample.id)?.createdAt.getTime()).toBe(now + dayMs)
})

it('limits the table to 50 rows, newest first, while totals count every order', async () => {
  const admin = await createUser(demoEnv.adminEmail)
  const now = new Date('2026-11-23T12:00:00Z').getTime()
  vi.spyOn(Date, 'now').mockReturnValue(now)
  const statuses = ['awaiting_shipment', 'shipped', 'fulfilled'] as const
  for (let index = 0; index < 55; index += 1) {
    await createOrder({
      isPaid: true,
      amountCents: 1000,
      Status: statuses[index % 3],
      createdAt: new Date(now - index * 60 * 1000),
    })
  }
  await createOrder({ isSample: true, isPaid: true, amountCents: 700, createdAt: new Date(now - 10 * dayMs) })

  const data = await getDashboardData(admin, { ...demoEnv, adminUserId: admin.id })
  expect(data.orders).toHaveLength(50)
  expect(data.totalOrders).toBe(56)
  const times = data.orders.map(order => order.createdAt.getTime())
  expect(times).toEqual([...times].sort((a, b) => b - a))
  expect(Object.values(data.countsByStatus).reduce((sum, count) => sum + count, 0)).toBe(56)
  // The sample is shifted to "now" and ties with the newest real order.
  expect(data.revenue7dCents).toBe(55 * 1000 + 700)
  expect(data.revenue30dCents).toBe(55 * 1000 + 700)
})

it('rejects a non-text orderId before querying the database', async () => {
  const admin = await createUser(demoEnv.adminEmail)
  mockKindeUser(admin)
  vi.stubEnv('ADMIN_USER_ID', admin.id)
  vi.stubEnv('DEMO_MODE', 'false')
  const spy = vi.spyOn(db.order, 'updateMany')
  for (const orderId of [123, null, undefined, {}, ['x'], '']) {
    await expect(updateOrderStatus({ orderId, status: 'shipped' } as never)).rejects.toThrow()
  }
  expect(spy).not.toHaveBeenCalled()
})
