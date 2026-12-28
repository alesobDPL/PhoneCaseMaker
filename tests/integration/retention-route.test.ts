import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dynamic, GET, maxDuration } from '@/app/api/cron/retention/route'
import { RUN_BUDGET_MS } from '@/config/retention'
import { db } from '@/db'
import { createConfiguration, resetDb } from '../helpers/db'

const fakes = vi.hoisted(() => ({
  databaseAccesses: [] as string[],
  list: vi.fn(),
  retrieve: vi.fn(),
  deleteFiles: vi.fn(),
  listFiles: vi.fn(),
}))

// Stripe y UploadThing siempre simulados.
vi.mock('@/lib/stripe', () => ({
  stripe: { checkout: { sessions: { list: fakes.list, retrieve: fakes.retrieve } } },
}))
vi.mock('uploadthing/server', () => ({
  UTApi: class {
    deleteFiles = fakes.deleteFiles
    listFiles = fakes.listFiles
  },
}))
// La base es real; solo se anota cada acceso para comprobar que un 401 no la toca.
vi.mock('@/db', async importOriginal => {
  const { db: real } = await importOriginal<typeof import('@/db')>()
  return {
    db: new Proxy(real, {
      get(target, property) {
        fakes.databaseAccesses.push(String(property))
        return Reflect.get(target, property)
      },
    }),
  }
})

const SECRET = 'cron-secret-de-prueba'
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000)

function request(authorization: string | null = `Bearer ${SECRET}`) {
  return new Request('http://localhost/api/cron/retention', {
    headers: authorization === null ? {} : { authorization },
  })
}

// Un diseño reciente con su archivo listado y otro abandonado.
async function seed() {
  await createConfiguration({ imageUrl: 'https://utfs.io/f/ancla', croppedImageUrl: null })
  await createConfiguration({
    imageUrl: 'https://utfs.io/f/viejo', croppedImageUrl: null, updatedAt: daysAgo(31),
  })
}

describe('GET /api/cron/retention', () => {
  beforeEach(async () => {
    await resetDb()
    vi.resetAllMocks()
    vi.spyOn(console, 'info').mockImplementation(() => undefined)
    vi.stubEnv('CRON_SECRET', SECRET)
    vi.stubEnv('RETENTION_MODE', undefined)
    vi.stubEnv('RETENTION_ORPHANS', undefined)
    vi.stubEnv('VERCEL_ENV', undefined)
    fakes.list.mockResolvedValue({ data: [], has_more: false })
    fakes.listFiles.mockResolvedValue({
      files: [{
        key: 'ancla', id: 'ancla', name: 'ancla.png', size: 10, customId: null, status: 'Uploaded',
        uploadedAt: daysAgo(40).getTime(),
      }],
      hasMore: false,
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it.each([
    ['sin CRON_SECRET', undefined, 'Bearer undefined'],
    ['sin CRON_SECRET ni cabecera', undefined, null],
    ['con CRON_SECRET vacío', '', 'Bearer '],
    ['sin cabecera', SECRET, null],
    ['con otro valor', SECRET, 'Bearer otro-secreto'],
    ['con el secreto sin Bearer', SECRET, SECRET],
  ])('responde 401 %s sin tocar la base', async (_case, secret, authorization) => {
    vi.stubEnv('CRON_SECRET', secret)
    vi.stubEnv('RETENTION_MODE', 'delete')
    vi.stubEnv('VERCEL_ENV', 'production')
    await seed()
    fakes.databaseAccesses.length = 0

    const response = await GET(request(authorization))

    expect(response.status).toBe(401)
    expect(await response.text()).toBe('')
    expect(fakes.databaseAccesses).toEqual([])
    expect(fakes.list).not.toHaveBeenCalled()
    expect(fakes.listFiles).not.toHaveBeenCalled()
    expect(await db.retentionRun.count()).toBe(0)
    expect(await db.configuration.count()).toBe(2)
  })

  it('responde 200 con el modo y los conteos, y sin más variables no borra nada', async () => {
    await seed()

    const response = await GET(request())

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      mode: 'dry-run', orphanMode: 'dry-run', configurationsEligible: 1, configurationsDeleted: 1, errorCodes: [],
    })
    expect(fakes.deleteFiles).not.toHaveBeenCalled()
    expect(await db.configuration.count()).toBe(2)
    expect(await db.retentionRun.count()).toBe(1)
  })

  it('responde 500 con los conteos si falló una fase', async () => {
    await seed()
    fakes.listFiles.mockRejectedValue(new Error('sin servicio'))

    const response = await GET(request())

    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({
      mode: 'dry-run', configurationsEligible: 1, errorCodes: ['files_unavailable'],
    })
  })

  // Sin ninguna imagen subida referenciada: solo la muestra.
  const seedSample = () =>
    createConfiguration({ imageUrl: '/samples/case-1.png', croppedImageUrl: '/samples/case-1.png' })

  it('responde 200 si el único código es el aviso no_references, sin tocar inventario ni cola', async () => {
    await seedSample()
    await db.uploadedFile.create({ data: { key: 'registrado' } })
    const uploaded = await db.uploadedFile.findMany()

    const response = await GET(request())

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ errorCodes: ['no_references'] })
    expect(await db.orphanFile.count()).toBe(0)
    expect(await db.uploadedFile.findMany()).toEqual(uploaded)
  })

  it('responde 500 si no_references llega con otro código', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubEnv('RETENTION_MODE', 'delete')
    vi.stubEnv('VERCEL_ENV', 'production')
    await seedSample()
    await db.uploadedFile.create({ data: { key: 'vencido', deleteAfter: daysAgo(1) } })
    fakes.deleteFiles.mockRejectedValue(new Error('sin servicio'))

    const response = await GET(request())

    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ errorCodes: ['files_unavailable', 'no_references'] })
  })

  it('responde 500 si se agota el tiempo', async () => {
    await seed()
    fakes.listFiles.mockImplementation(async () => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + RUN_BUDGET_MS)
      return {
        files: [{
          key: 'ancla', id: 'ancla', name: 'ancla.png', size: 10, customId: null, status: 'Uploaded',
          uploadedAt: daysAgo(40).getTime(),
        }],
        hasMore: true,
      }
    })

    const response = await GET(request())

    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ errorCodes: ['budget_exhausted'] })
  })

  it('es dinámica, dura como máximo 60 segundos y está programada una vez al día', () => {
    expect(dynamic).toBe('force-dynamic')
    expect(maxDuration).toBe(60)
    expect(JSON.parse(readFileSync('vercel.json', 'utf8')))
      .toEqual({ crons: [{ path: '/api/cron/retention', schedule: '0 6 * * *' }] })
  })
})
