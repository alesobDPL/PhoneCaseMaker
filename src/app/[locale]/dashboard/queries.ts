import { isCurrency, type Currency } from '@/config/currencies'
import { db } from '@/db'
import { canUpdateOrder, canViewDashboard, isAdmin, type AuthzEnv, type DashboardUser } from '@/lib/authz'
import type { OrderStatus, Prisma } from '@prisma/client'

const DAY_MS = 24 * 60 * 60 * 1000
export const DASHBOARD_TABLE_LIMIT = 50

const orderInclude = {
  user: { select: { email: true } },
  configuration: { select: { id: true, width: true, height: true } },
} satisfies Prisma.OrderInclude

type RevenueByCurrency = Partial<Record<Currency, number>>

function addRevenue(totals: RevenueByCurrency, currency: string, cents: number) {
  if (!isCurrency(currency)) return
  totals[currency] = (totals[currency] ?? 0) + cents
}

async function realRevenue(where: Prisma.OrderWhereInput, from: Date, to: Date): Promise<Array<{ currency: string; cents: number }>> {
  const groups = await db.order.groupBy({
    by: ['currency'],
    where: { ...where, createdAt: { gte: from, lte: to } },
    _sum: { amountCents: true },
  })
  return groups.map(group => ({ currency: group.currency, cents: group._sum.amountCents ?? 0 }))
}

export async function getDashboardData(
  user: DashboardUser,
  env: AuthzEnv,
) {
  if (!canViewDashboard(user, env)) throw new Error('Unauthorized')

  const now = Date.now()
  const nowDate = new Date(now)
  // Real orders never shift. Samples are few, so they are read whole and shifted in memory.
  const realWhere: Prisma.OrderWhereInput = {
    isPaid: true,
    isSample: false,
    ...(isAdmin(user, env) ? {} : { userId: user.id }),
  }

  const [samples, realOrders, realStatusGroups, real7d, real30d] = await Promise.all([
    db.order.findMany({ where: { isPaid: true, isSample: true }, include: orderInclude }),
    db.order.findMany({
      where: realWhere,
      include: orderInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: DASHBOARD_TABLE_LIMIT,
    }),
    db.order.groupBy({ by: ['Status'], where: realWhere, _count: { _all: true } }),
    realRevenue(realWhere, new Date(now - 7 * DAY_MS), nowDate),
    realRevenue(realWhere, new Date(now - 30 * DAY_MS), nowDate),
  ])

  // Read-only date shift so a demo seed older than 30 days still shows recent revenue.
  const newestSample = samples.reduce((max, sample) => Math.max(max, sample.createdAt.getTime()), -Infinity)
  const offset = samples.length === 0 ? 0 : Math.max(0, now - newestSample)
  const shiftedSamples = samples.map(sample => ({ ...sample, createdAt: new Date(sample.createdAt.getTime() + offset) }))

  const revenue7dByCurrency: RevenueByCurrency = {}
  const revenue30dByCurrency: RevenueByCurrency = {}
  for (const { currency, cents } of real7d) addRevenue(revenue7dByCurrency, currency, cents)
  for (const { currency, cents } of real30d) addRevenue(revenue30dByCurrency, currency, cents)

  const countsByStatus: Record<OrderStatus, number> = {
    awaiting_shipment: 0,
    shipped: 0,
    fulfilled: 0,
  }
  for (const group of realStatusGroups) countsByStatus[group.Status] += group._count._all

  for (const sample of shiftedSamples) {
    countsByStatus[sample.Status] += 1
    const age = now - sample.createdAt.getTime()
    if (age < 0) continue
    if (age <= 7 * DAY_MS) addRevenue(revenue7dByCurrency, sample.currency, sample.amountCents)
    if (age <= 30 * DAY_MS) addRevenue(revenue30dByCurrency, sample.currency, sample.amountCents)
  }

  const visible = [...shiftedSamples, ...realOrders]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, DASHBOARD_TABLE_LIMIT)

  return {
    revenue7dCents: revenue7dByCurrency.usd ?? 0,
    revenue30dCents: revenue30dByCurrency.usd ?? 0,
    revenue7dByCurrency,
    revenue30dByCurrency,
    countsByStatus,
    totalOrders: Object.values(countsByStatus).reduce((sum, count) => sum + count, 0),
    orders: visible.map(({ model, color, material, finish, imageUrl, croppedImageUrl, configuration, ...order }) => ({
      ...order,
      configuration: { ...configuration, model, color, material, finish, imageUrl, croppedImageUrl },
      canUpdate: canUpdateOrder(user, order, env),
    })),
  }
}
