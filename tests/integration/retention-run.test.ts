import { inspect } from 'node:util'
import type { PrismaClient, RetentionRun } from '@prisma/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RUN_BUDGET_MS } from '@/config/retention'
import { db } from '@/db'
import { runRetention } from '@/lib/retention/run-retention'
import type { StripeSessions } from '@/lib/retention/stripe-guard'
import type { FileStore } from '@/lib/retention/types'
import { createConfiguration, createOrder, createUser, resetDb } from '../helpers/db'

const DAY = 86_400_000
const now = new Date()
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY)
const url = (key: string) => `https://utfs.io/f/${key}`

const env = (vars: Record<string, string> = {}) => vars as NodeJS.ProcessEnv
const real = env({ RETENTION_MODE: 'delete', VERCEL_ENV: 'production' })
const realWithOrphans = env({ ...real, RETENTION_ORPHANS: 'delete' })

// Stripe y UploadThing siempre simulados.
function fakeStripe(open: string[] = [], complete: string[] = []) {
  const list = vi.fn(async (params: { status: string }) => ({
    data: (params.status === 'open' ? open : complete)
      .map((orderId, index) => ({ id: `cs_${index}`, metadata: { orderId } })),
    has_more: false,
  }))
  const retrieve = vi.fn(async (id: string) => ({ id, status: 'expired' }))
  return { list, sessions: { list, retrieve } as unknown as StripeSessions }
}

function fakeStore(keys: string[] = []) {
  const stored = new Set(keys)
  return {
    deleteFiles: vi.fn<FileStore['deleteFiles']>(async requested => {
      const removed = ([] as string[]).concat(requested).filter(key => stored.delete(key))
      return { success: true, deletedCount: removed.length }
    }),
    listFiles: vi.fn<FileStore['listFiles']>(async () => ({
      files: Array.from(stored, key => ({
        key, id: key, name: `${key}.png`, size: 10, customId: null, status: 'Uploaded' as const,
        uploadedAt: daysAgo(40).getTime(),
      })),
      hasMore: false,
    })),
  }
}

// Diseño y pedido abandonados hace 31 días, con los archivos `<name>-original` y `<name>-crop`.
async function abandonedDesign(name: string) {
  return createConfiguration({
    imageUrl: url(`${name}-original`), croppedImageUrl: url(`${name}-crop`),
    createdAt: daysAgo(32), updatedAt: daysAgo(31),
  })
}

async function abandonedOrder(name: string, overrides: Parameters<typeof createOrder>[0] = {}) {
  const configuration = await abandonedDesign(name)
  return createOrder({
    configurationId: configuration.id, createdAt: daysAgo(32), updated: daysAgo(31), ...overrides,
  })
}

// Diseño reciente: deja una referencia en la base para que la fase de sueltos no se cancele.
const anchor = () => createConfiguration({ imageUrl: url('ancla'), croppedImageUrl: null })

const queueFile = (key: string, data: { ownerTokenHash?: string } = {}) =>
  db.uploadedFile.create({ data: { key, createdAt: daysAgo(40), deleteAfter: daysAgo(1), ...data } })

const seedOrphan = (key: string) => db.orphanFile.create({
  data: {
    key, name: `${key}.png`, size: 10, uploadedAt: daysAgo(40),
    firstSeenAt: daysAgo(8), lastSeenAt: daysAgo(1),
  },
})

function run(deps: Partial<Parameters<typeof runRetention>[0]> = {}) {
  return runRetention({
    db, sessions: fakeStripe().sessions, files: fakeStore(['ancla']), env: real, now, ...deps,
  })
}

function counts(row: RetentionRun) {
  const { id, mode, orphanMode, startedAt, finishedAt, ...rest } = row
  return rest
}

const noCounts = {
  ordersEligible: 0, ordersDeleted: 0, ordersBlocked: 0, configurationsEligible: 0, configurationsDeleted: 0,
  filesDue: 0, filesDeleted: 0, filesFailed: 0, filesStillReferenced: 0, orphansFound: 0, orphansQueued: 0,
  errorCodes: [],
}

async function snapshotTables() {
  return {
    orders: await db.order.findMany({ orderBy: { id: 'asc' } }),
    configurations: await db.configuration.findMany({ orderBy: { id: 'asc' } }),
    users: await db.user.findMany({ orderBy: { id: 'asc' } }),
    shippingAddresses: await db.shippingAddress.findMany({ orderBy: { id: 'asc' } }),
    billingAddresses: await db.billingAddress.findMany({ orderBy: { id: 'asc' } }),
    uploadedFiles: await db.uploadedFile.findMany({ orderBy: { key: 'asc' } }),
  }
}

describe('runRetention', () => {
  let consoleSpies: ReturnType<typeof vi.spyOn>[]
  const logged = () => inspect(consoleSpies.flatMap(spy => spy.mock.calls), { depth: Infinity })

  beforeEach(async () => {
    await resetDb()
    consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const)
      .map(level => vi.spyOn(console, level).mockImplementation(() => undefined))
  })
  afterEach(() => vi.restoreAllMocks())

  it('la segunda ejecución real borra los archivos de lo que borró la primera', async () => {
    await anchor()
    await abandonedOrder('viejo')
    const files = fakeStore(['ancla', 'viejo-original', 'viejo-crop'])

    const first = await run({ files })

    expect(first).toMatchObject({ mode: 'delete', orphanMode: 'dry-run', startedAt: now })
    expect(first.finishedAt).toBeInstanceOf(Date)
    expect(counts(first)).toEqual({
      ...noCounts, ordersEligible: 1, ordersDeleted: 1, configurationsEligible: 1, configurationsDeleted: 1,
    })
    expect(files.deleteFiles).not.toHaveBeenCalled()
    expect(await db.retentionRun.findUnique({ where: { id: first.id } })).toEqual(first)

    const second = await run({ files, now: new Date(now.getTime() + DAY) })

    expect(counts(second)).toEqual({ ...noCounts, filesDue: 2, filesDeleted: 2 })
    expect(files.deleteFiles.mock.calls.flatMap(([keys]) => keys).sort()).toEqual(['viejo-crop', 'viejo-original'])
    expect(await db.uploadedFile.count()).toBe(0)
    expect(await db.retentionRun.count()).toBe(2)
  })

  it('un fallo de Stripe no impide las demás fases', async () => {
    await anchor()
    await abandonedOrder('viejo')
    await abandonedDesign('solo')
    await queueFile('vencido')
    const stripe = fakeStripe()
    stripe.list.mockRejectedValue(new Error('Stripe unavailable'))
    const files = fakeStore(['ancla', 'viejo-original', 'viejo-crop', 'vencido', 'suelto'])

    const result = await run({ sessions: stripe.sessions, files })

    expect(counts(result)).toEqual({
      ...noCounts, filesDue: 1, filesDeleted: 1, configurationsEligible: 1, configurationsDeleted: 1,
      orphansFound: 1, errorCodes: ['stripe_unavailable'],
    })
    expect(await db.order.count()).toBe(1)
  })

  it('si una fase lanza anota unexpected sin el error y siguen las demás', async () => {
    await anchor()
    await abandonedOrder('viejo')
    const failing = db.$extends({
      query: { uploadedFile: { async count() { throw new Error(url('clave-en-el-error')) } } },
    }) as unknown as PrismaClient

    const result = await run({ db: failing, files: fakeStore(['ancla', 'suelto']) })

    expect(counts(result)).toEqual({
      ...noCounts, ordersEligible: 1, ordersDeleted: 1, configurationsEligible: 1, configurationsDeleted: 1,
      orphansFound: 1, errorCodes: ['unexpected'],
    })
    expect(result.finishedAt).toBeInstanceOf(Date)
    expect(logged()).not.toContain('clave-en-el-error')
  })

  it('una fase que falla a medias deja sus conteos, siguen las demás y lo registra una vez', async () => {
    await anchor()
    await abandonedOrder('uno')
    await abandonedOrder('dos')
    await queueFile('vencido')
    let calls = 0
    const failing = db.$extends({
      query: {
        order: {
          async deleteMany({ args, query }) {
            if (++calls === 2) throw new Error(url('clave-en-el-error'))
            return query(args)
          },
        },
      },
    }) as unknown as PrismaClient
    const files = fakeStore(['ancla', 'uno-original', 'uno-crop', 'dos-original', 'dos-crop', 'vencido', 'suelto'])

    const result = await run({ db: failing, files })

    const expected = {
      ...noCounts, ordersEligible: 2, ordersDeleted: 1, configurationsEligible: 1, configurationsDeleted: 1,
      filesDue: 1, filesDeleted: 1, orphansFound: 1, errorCodes: ['unexpected'],
    }
    expect(counts(result)).toEqual(expected)
    expect(counts((await db.retentionRun.findUniqueOrThrow({ where: { id: result.id } })))).toEqual(expected)
    expect(vi.mocked(console.error).mock.calls).toEqual([['Retention phase failed', { phase: 'orders' }]])
    expect(logged()).not.toContain('clave-en-el-error')
    expect(logged()).not.toContain('https://')
  })

  it('no repite un código de error', async () => {
    await anchor()
    await queueFile('vencido')
    const files = fakeStore(['ancla'])
    files.deleteFiles.mockResolvedValue({ success: false, deletedCount: 0 })
    files.listFiles.mockRejectedValue(new Error('sin servicio'))

    const result = await run({ files })

    expect(counts(result)).toEqual({ ...noCounts, filesDue: 1, filesFailed: 1, errorCodes: ['files_unavailable'] })
  })

  it('las cuatro fases comparten un solo plazo', async () => {
    await anchor()
    await abandonedOrder('viejo')
    await abandonedDesign('solo')
    await queueFile('vencido')
    const files = fakeStore(['ancla', 'vencido'])
    // La primera fase consume todo el presupuesto.
    files.deleteFiles.mockImplementation(async () => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + RUN_BUDGET_MS)
      return { success: true, deletedCount: 1 }
    })

    const result = await run({ files })

    expect(counts(result)).toEqual(
      { ...noCounts, filesDue: 1, filesDeleted: 1, errorCodes: ['budget_exhausted'] })
    expect(files.listFiles).not.toHaveBeenCalled()
    expect(await db.order.count()).toBe(1)
  })

  it('crea la fila al empezar, así una ejecución cortada queda sin finishedAt', async () => {
    await anchor()
    const files = fakeStore(['ancla'])
    const list = files.listFiles.getMockImplementation()!
    let during: RetentionRun[] = []
    files.listFiles.mockImplementation(async options => {
      during = await db.retentionRun.findMany()
      return list(options)
    })

    const result = await run({ files })

    expect(during).toMatchObject([{ id: result.id, mode: 'delete', startedAt: now, finishedAt: null }])
  })

  it.each([
    ['sin variables', env()],
    ['con delete fuera de producción', env({ ...realWithOrphans, VERCEL_ENV: 'preview' })],
  ])('la simulación %s solo escribe el resumen y el inventario, y cuenta igual que la real', async (_case, vars) => {
    await anchor()
    const address = { name: 'Test', street: 'Street 1', city: 'City', postalCode: '1', country: 'CL' }
    await abandonedOrder('pagado', {
      isPaid: true,
      shippingAddressId: (await db.shippingAddress.create({ data: address })).id,
      billingAddressId: (await db.billingAddress.create({ data: address })).id,
    })
    await abandonedOrder('borrable', { stripeSessionId: 'cs_old' })
    const protectedOrder = await abandonedOrder('protegido')
    await abandonedDesign('solo')
    await queueFile('vencido')
    await queueFile('ancla')
    await seedOrphan('suelto')
    const keys = ['ancla', 'vencido', 'suelto', 'nuevo', ...['pagado', 'borrable', 'protegido', 'solo']
      .flatMap(name => [`${name}-original`, `${name}-crop`])]
    const expected = {
      ...noCounts,
      ordersEligible: 2, ordersDeleted: 1, ordersBlocked: 1, configurationsEligible: 2, configurationsDeleted: 2,
      filesDue: 2, filesDeleted: 1, filesStillReferenced: 1, orphansFound: 2, orphansQueued: 1,
    }
    const before = await snapshotTables()
    const files = fakeStore(keys)

    const simulated = await run({ env: vars, files, sessions: fakeStripe([protectedOrder.id]).sessions })

    expect(simulated).toMatchObject({ mode: 'dry-run', orphanMode: 'dry-run' })
    expect(counts(simulated)).toEqual(expected)
    expect(await snapshotTables()).toEqual(before)
    expect(files.deleteFiles).not.toHaveBeenCalled()

    const result = await run({ env: realWithOrphans, files, sessions: fakeStripe([protectedOrder.id]).sessions })

    expect(result).toMatchObject({ mode: 'delete', orphanMode: 'delete' })
    expect(counts(result)).toEqual(expected)
  })

  it('ni la fila ni la consola contienen correos, ids, URL, claves, hashes ni nombres de archivo', async () => {
    await anchor()
    const user = await createUser('comprador@privado.example')
    const order = await abandonedOrder('abandonado', { userId: user.id })
    const unreconciled = await abandonedOrder('cobrado', { userId: user.id })
    await queueFile('clave-en-cola', { ownerTokenHash: 'hash-privado' })
    await seedOrphan('foto-privada')
    const files = fakeStore(['ancla', 'foto-privada', 'abandonado-original', 'cobrado-original'])
    files.deleteFiles.mockRejectedValue(new Error(url('clave-en-cola')))
    const sessions = fakeStripe([], [unreconciled.id]).sessions

    const result = await run({ env: realWithOrphans, files, sessions })

    expect(result).toMatchObject({ ordersDeleted: 1, ordersBlocked: 1, orphansQueued: 1 })
    const output = `${JSON.stringify(result)}\n${logged()}`
    for (const secret of [
      'privado.example', user.id, 'https://', 'clave-en-cola', 'hash-privado', 'foto-privada',
      'abandonado-original', 'abandonado-crop', 'cobrado-original', 'ancla', order.id,
    ]) expect(output).not.toContain(secret)
    // El registro lleva los mismos conteos que la fila.
    expect(console.info).toHaveBeenCalledWith(
      'Retention run', { mode: 'delete', orphanMode: 'delete', ...counts(result) })
  })
})
