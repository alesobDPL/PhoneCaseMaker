import { readFile } from 'node:fs/promises'
import { beforeEach, expect, it } from 'vitest'
import { db } from '@/db'
import { createConfiguration, createOrder, createUser, resetDb } from '../helpers/db'

beforeEach(resetDb)

it('fills only missing snapshots and owners, preferring the earliest paid order', async () => {
  const configuration = await createConfiguration()
  const unpaidOnly = await createConfiguration()
  const empty = await createConfiguration()
  const firstUser = await createUser()
  const paidUser = await createUser()
  const earlier = new Date('2026-01-01')
  const later = new Date('2026-02-01')
  await createOrder({ configurationId: configuration.id, userId: firstUser.id, createdAt: earlier })
  await createOrder({ configurationId: configuration.id, userId: paidUser.id, createdAt: later, isPaid: true })
  await createOrder({
    configurationId: configuration.id, userId: firstUser.id, createdAt: new Date('2026-03-01'), isPaid: true,
  })
  await createOrder({ configurationId: unpaidOnly.id, userId: paidUser.id, createdAt: later })
  await createOrder({ configurationId: unpaidOnly.id, userId: firstUser.id, createdAt: earlier })
  await db.order.updateMany({
    data: { model: null, color: null, material: null, finish: null, imageUrl: null, croppedImageUrl: null },
  })
  await db.configuration.updateMany({ data: { userId: null } })

  const migration = await readFile(
    'prisma/migrations/20261127120000_configuration_owner_order_snapshot/migration.sql', 'utf8',
  )
  const block = /^-- BACKFILL START\r?\n([\s\S]*?)^-- BACKFILL END\r?$/m.exec(migration)
  expect(block).not.toBeNull()
  const statements = block![1].split(';').map(sql => sql.trim()).filter(Boolean)
  async function runBackfill() {
    const counts = []
    for (const sql of statements) counts.push(await db.$executeRawUnsafe(sql))
    return counts
  }
  await runBackfill()

  const orders = await db.order.findMany({ where: { configurationId: configuration.id } })
  const { model, color, material, finish, imageUrl, croppedImageUrl } = configuration
  for (const order of orders) {
    expect(order).toMatchObject({ model, color, material, finish, imageUrl, croppedImageUrl })
  }
  for (const [id, owner] of [[configuration.id, paidUser.id], [unpaidOnly.id, firstUser.id], [empty.id, null]] as const) {
    expect((await db.configuration.findUniqueOrThrow({ where: { id } })).userId).toBe(owner)
  }
  expect(await runBackfill()).toEqual(statements.map(() => 0))
})
