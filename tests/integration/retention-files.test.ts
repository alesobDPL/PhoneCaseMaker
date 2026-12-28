import type { PrismaClient } from '@prisma/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db'
import { markFilesForDeletion } from '@/lib/retention/file-queue'
import type { RetentionMode } from '@/lib/retention/mode'
import { reconcileOrphans } from '@/lib/retention/orphan-files'
import { purgeFiles } from '@/lib/retention/purge-files'
import type { FileStore } from '@/lib/retention/types'
import { createConfiguration, createOrder, resetDb } from '../helpers/db'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

const DAY = 86_400_000
const now = new Date('2026-06-01T00:00:00Z')
const daysAgo = (days: number, from = now) => new Date(from.getTime() - days * DAY)
const inDays = (days: number) => daysAgo(-days)

const url = (key: string) => `https://utfs.io/f/${key}`

type Listed = Awaited<ReturnType<FileStore['listFiles']>>['files'][number]

function listed(key: string, overrides: Partial<Listed> = {}): Listed {
  return {
    key, id: key, name: `${key}.png`, size: 10, customId: null, status: 'Uploaded',
    uploadedAt: daysAgo(40).getTime(), ...overrides,
  }
}

// UploadThing siempre simulado: ninguna prueba hace llamadas reales.
function fakeStore(files: Listed[] = []) {
  return {
    deleteFiles: vi.fn<FileStore['deleteFiles']>(async keys => ({
      success: true, deletedCount: Array.isArray(keys) ? keys.length : 1,
    })),
    listFiles: vi.fn<FileStore['listFiles']>(async opts => {
      const offset = opts?.offset ?? 0
      const limit = opts?.limit ?? 500
      return { files: files.slice(offset, offset + limit), hasMore: offset + limit < files.length }
    }),
  }
}

const context = (mode: RetentionMode = 'delete', at = now) => ({
  db, now: at, mode, deadline: Date.now() + 30_000,
})

async function queue(keys: string[], overrides: { deleteAfter?: Date; attempts?: number } = {}) {
  await db.uploadedFile.createMany({
    data: keys.map(key => ({ key, createdAt: daysAgo(40), deleteAfter: daysAgo(1), ...overrides })),
  })
}

async function reference(...keys: string[]) {
  for (const key of keys) await createConfiguration({ imageUrl: url(key), croppedImageUrl: null })
}

const uploadedKeys = async () =>
  (await db.uploadedFile.findMany({ orderBy: { key: 'asc' } })).map(row => row.key)
const orphanKeys = async () =>
  (await db.orphanFile.findMany({ orderBy: { key: 'asc' } })).map(row => row.key)

// Adelanta el reloj más allá del plazo de `context()`.
function expireDeadline() {
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
}

const requested = (store: ReturnType<typeof fakeStore>) =>
  store.deleteFiles.mock.calls.map(([keys]) => ([] as string[]).concat(keys))

// Cliente que ejecuta `hook` después de cada `findMany` del modelo: sirve para provocar carreras.
function racingDb(model: 'Configuration' | 'OrphanFile', hook: (call: number) => Promise<unknown>) {
  let calls = 0
  return db.$extends({
    query: {
      $allModels: {
        async findMany({ model: queried, args, query }) {
          const result = await query(args)
          if (queried === model) await hook(++calls)
          return result
        },
      },
    },
  }) as unknown as PrismaClient
}

describe('purgeFiles', () => {
  it('borra una clave vencida y su fila, y deja la que no ha vencido', async () => {
    await queue(['vencida'])
    await queue(['en-espera'], { deleteAfter: inDays(1) })
    await db.uploadedFile.create({ data: { key: 'en-uso-sin-marca' } })
    const files = fakeStore()

    const result = await purgeFiles({ ...context(), files })

    expect(result).toEqual({ due: 1, deleted: 1, failed: 0, stillReferenced: 0 })
    expect(requested(files)).toEqual([['vencida']])
    expect(await uploadedKeys()).toEqual(['en-espera', 'en-uso-sin-marca'])
  })

  it('conserva la imagen que comparten un pedido borrado y otro pagado', async () => {
    const configuration = await createConfiguration({
      imageUrl: url('compartida'), croppedImageUrl: null,
    })
    await createOrder({
      configurationId: configuration.id, isPaid: true,
      imageUrl: 'https://miapp.ufs.sh/f/compartida', croppedImageUrl: url('recorte-pagado'),
    })
    // Lo que deja en la cola el borrado del pedido abandonado.
    await db.$transaction(tx => markFilesForDeletion(tx, [
      { url: url('compartida'), createdAt: daysAgo(40) },
      { url: url('recorte-pagado'), createdAt: daysAgo(40) },
      { url: url('solo-abandonado'), createdAt: daysAgo(40) },
    ], daysAgo(1)))
    const files = fakeStore()

    const result = await purgeFiles({ ...context(), files })

    expect(result).toEqual({ due: 3, deleted: 1, failed: 0, stillReferenced: 2 })
    expect(requested(files)).toEqual([['solo-abandonado']])
    expect(await db.uploadedFile.findMany({ select: { key: true, deleteAfter: true }, orderBy: { key: 'asc' } }))
      .toEqual([{ key: 'compartida', deleteAfter: null }, { key: 'recorte-pagado', deleteAfter: null }])
  })

  it.each([
    ['lanza', async () => { throw new Error('sin servicio') }],
    ['devuelve success: false', async () => ({ success: false, deletedCount: 0 })],
  ])('si UploadThing %s reintenta al día siguiente', async (_case, fail) => {
    await queue(['uno', 'dos'])
    const files = fakeStore()
    files.deleteFiles.mockImplementationOnce(fail)

    const first = await purgeFiles({ ...context(), files })

    expect(first).toEqual({ due: 2, deleted: 0, failed: 2, stillReferenced: 0, errorCode: 'files_unavailable' })
    expect(await db.uploadedFile.findMany({ select: { attempts: true } }))
      .toEqual([{ attempts: 1 }, { attempts: 1 }])

    const second = await purgeFiles({ ...context('delete', inDays(1)), files })

    expect(second).toEqual({ due: 2, deleted: 2, failed: 0, stillReferenced: 0 })
    expect(requested(files).slice(1).map(keys => keys.length)).toEqual([1, 1])
    expect(await db.uploadedFile.count()).toBe(0)
  })

  it('las nuevas van en grupos de 100 y las falladas de una en una, como máximo 20', async () => {
    const fresh = Array.from({ length: 250 }, (_, i) => `nueva-${String(i).padStart(3, '0')}`)
    const retries = Array.from({ length: 25 }, (_, i) => `fallada-${String(i).padStart(2, '0')}`)
    await queue(fresh)
    await queue(retries, { attempts: 1 })
    const files = fakeStore()

    const result = await purgeFiles({ ...context(), files })

    expect(result).toEqual({ due: 275, deleted: 200, failed: 0, stillReferenced: 0 })
    expect(requested(files).map(keys => keys.length)).toEqual([100, 80, ...Array(20).fill(1)])
    expect(await db.uploadedFile.count()).toBe(75)
  })

  it('desde 5 intentos registra un error solo con el conteo', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await queue(['clave-secreta'], { attempts: 3 })
    const files = fakeStore()
    files.deleteFiles.mockRejectedValue(new Error('clave-secreta'))

    await purgeFiles({ ...context(), files })
    expect(error).not.toHaveBeenCalled()

    await purgeFiles({ ...context(), files })

    expect(error.mock.calls).toEqual([['Files that keep failing to delete', { count: 1 }]])
    expect(await db.uploadedFile.findFirst()).toMatchObject({ attempts: 5 })
  })

  it('repetir la ejecución no falla ni vuelve a llamar', async () => {
    await queue(['unica'])
    const files = fakeStore()

    await purgeFiles({ ...context(), files })
    const again = await purgeFiles({ ...context(), files })

    expect(again).toEqual({ due: 0, deleted: 0, failed: 0, stillReferenced: 0 })
    expect(files.deleteFiles).toHaveBeenCalledTimes(1)
  })

  it('acepta un deletedCount menor y registra la diferencia', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await queue(['uno', 'dos'])
    const files = fakeStore()
    files.deleteFiles.mockResolvedValue({ success: true, deletedCount: 1 })

    const result = await purgeFiles({ ...context(), files })

    expect(result).toEqual({ due: 2, deleted: 2, failed: 0, stillReferenced: 0 })
    expect(warn.mock.calls).toEqual([['Fewer files deleted than requested', { requested: 2, deleted: 1 }]])
    expect(await db.uploadedFile.count()).toBe(0)
  })

  it('una URL que no sabe interpretar detiene la fase', async () => {
    await queue(['vencida'])
    await createConfiguration({ imageUrl: 'https://example.com/desconocida.jpg', croppedImageUrl: null })
    const before = await db.uploadedFile.findMany()
    const files = fakeStore()

    const result = await purgeFiles({ ...context(), files })

    expect(result).toEqual({ due: 1, deleted: 0, failed: 0, stillReferenced: 0, errorCode: 'unparsed_url' })
    expect(files.deleteFiles).not.toHaveBeenCalled()
    expect(await db.uploadedFile.findMany()).toEqual(before)
  })

  it('en simulación no llama a deleteFiles ni cambia las filas, y cuenta igual', async () => {
    await queue(['libre', 'en-uso'])
    await reference('en-uso')
    const before = await db.uploadedFile.findMany({ orderBy: { key: 'asc' } })
    const files = fakeStore()

    const result = await purgeFiles({ ...context('dry-run'), files })

    expect(result).toEqual({ due: 2, deleted: 1, failed: 0, stillReferenced: 1 })
    expect(files.deleteFiles).not.toHaveBeenCalled()
    expect(await db.uploadedFile.findMany({ orderBy: { key: 'asc' } })).toEqual(before)
  })

  it('con el plazo agotado no llama a UploadThing', async () => {
    await queue(['vencida'])
    const files = fakeStore()

    const result = await purgeFiles({ ...context(), deadline: Date.now() - 1, files })

    expect(result).toEqual({ due: 1, deleted: 0, failed: 0, stillReferenced: 0, errorCode: 'budget_exhausted' })
    expect(files.deleteFiles).not.toHaveBeenCalled()
    expect(await uploadedKeys()).toEqual(['vencida'])
  })

  it('vuelve a comprobar las referencias antes de cada llamada', async () => {
    await queue(['primera'], { attempts: 1, deleteAfter: daysAgo(2) })
    await queue(['segunda'], { attempts: 1 })
    const files = fakeStore()
    files.deleteFiles.mockImplementationOnce(async () => {
      await reference('segunda')
      return { success: true, deletedCount: 1 }
    })

    const result = await purgeFiles({ ...context(), files })

    expect(result).toEqual({ due: 2, deleted: 1, failed: 0, stillReferenced: 1 })
    expect(requested(files)).toEqual([['primera']])
    expect(await db.uploadedFile.findMany()).toMatchObject([{ key: 'segunda', deleteAfter: null }])
  })

  const manyKeys = Array.from({ length: 150 }, (_, i) => `nueva-${String(i).padStart(3, '0')}`)

  it('con el plazo vencido entre dos grupos conserva lo borrado y lo anota', async () => {
    await queue(manyKeys)
    const files = fakeStore()
    files.deleteFiles.mockImplementationOnce(async () => {
      expireDeadline()
      return { success: true, deletedCount: 100 }
    })

    const result = await purgeFiles({ ...context(), files })

    expect(result).toEqual({
      due: 150, deleted: 100, failed: 0, stillReferenced: 0, errorCode: 'budget_exhausted',
    })
    expect(await db.uploadedFile.count()).toBe(50)
  })

  it('no pierde files_unavailable si después vence el plazo', async () => {
    await queue(manyKeys)
    const files = fakeStore()
    files.deleteFiles.mockImplementationOnce(async () => {
      expireDeadline()
      return { success: false, deletedCount: 0 }
    })

    const result = await purgeFiles({ ...context(), files })

    expect(result).toEqual({
      due: 150, deleted: 0, failed: 100, stillReferenced: 0, errorCode: 'files_unavailable',
    })
  })

  it('si fallan las filas tras confirmar UploadThing, conserva deleted y anota unexpected', async () => {
    await queue(['uno', 'dos'])
    const failing = db.$extends({
      query: { uploadedFile: { async deleteMany() { throw new Error('sin base') } } },
    }) as unknown as PrismaClient

    const result = await purgeFiles({ ...context(), db: failing, files: fakeStore() })

    expect(result).toEqual({ due: 2, deleted: 2, failed: 0, stillReferenced: 0, errorCode: 'unexpected' })
    expect(await uploadedKeys()).toEqual(['dos', 'uno'])
  })
})

describe('reconcileOrphans', () => {
  // Una referencia presente en el listado, para que la fase no se cancele.
  const anchor = listed('ancla')
  beforeEach(() => reference('ancla'))

  const run = (
    files: FileStore,
    options: { mode?: RetentionMode; orphanMode?: RetentionMode; at?: Date } = {},
  ) => {
    const { mode = 'delete', orphanMode = mode, at = now } = options
    return reconcileOrphans({ ...context(mode, at), orphanMode, files })
  }

  const seedOrphan = (key: string, data: { firstSeenAt?: Date; keep?: boolean } = {}) =>
    db.orphanFile.create({
      data: {
        key, name: `${key}.png`, size: 10, uploadedAt: daysAgo(40),
        firstSeenAt: daysAgo(8), lastSeenAt: daysAgo(1), ...data,
      },
    })

  it('solo son candidatos los archivos sueltos que pasan todas las protecciones', async () => {
    await db.uploadedFile.create({ data: { key: 'registrado' } })
    await reference('referenciado')
    const files = fakeStore([
      anchor,
      listed('referenciado'),
      listed('registrado'),
      listed('desarrollo', { name: 'nonprod__foto.png' }),
      listed('reciente', { uploadedAt: daysAgo(29).getTime() }),
      listed('subiendo', { status: 'Uploading' }),
      listed('fallido', { status: 'Failed' }),
      listed('borrandose', { status: 'Deletion Pending' }),
      listed('de-1970', { uploadedAt: 0 }),
      listed('futuro', { uploadedAt: inDays(1).getTime() }),
      listed('sin-fecha', { uploadedAt: Number.NaN }),
      listed('suelto'),
    ])

    const result = await run(files)

    expect(result).toEqual({ found: 1, queued: 0 })
    expect(await db.orphanFile.findMany()).toEqual([{
      key: 'suelto', name: 'suelto.png', size: 10, uploadedAt: daysAgo(40),
      firstSeenAt: now, lastSeenAt: now, keep: false,
    }])
    expect(await uploadedKeys()).toEqual(['registrado'])
    expect(files.deleteFiles).not.toHaveBeenCalled()
  })

  it('uploadedAt en segundos y en milisegundos da la misma fecha', async () => {
    const ms = daysAgo(40).getTime()

    await run(fakeStore([anchor, listed('en-segundos', { uploadedAt: ms / 1000 }), listed('en-ms')]))

    expect((await db.orphanFile.findMany()).map(row => row.uploadedAt)).toEqual([daysAgo(40), daysAgo(40)])
  })

  it('pasa a la cola tras 7 días y la fase de archivos lo borra al día siguiente', async () => {
    const files = fakeStore([anchor, listed('suelto')])

    expect(await run(files)).toEqual({ found: 1, queued: 0 })
    expect(await run(files, { at: inDays(7) })).toEqual({ found: 1, queued: 1 })

    expect(await db.uploadedFile.findMany()).toEqual([{
      key: 'suelto', ownerTokenHash: null, userId: null, createdAt: daysAgo(40),
      deleteAfter: inDays(7), attempts: 0,
    }])
    expect(await db.orphanFile.count()).toBe(0)
    expect(files.deleteFiles).not.toHaveBeenCalled()

    await purgeFiles({ ...context('delete', inDays(8)), files })

    expect(requested(files)).toEqual([['suelto']])
    expect(await db.uploadedFile.count()).toBe(0)
  })

  it.each([
    ['visto hace 6 días', { firstSeenAt: daysAgo(6) }, {}, 0],
    ['con keep', { keep: true }, {}, 0],
    ['con orphanMode en simulación', {}, { orphanMode: 'dry-run' as const }, 1],
    ['con mode en simulación', {}, { mode: 'dry-run' as const, orphanMode: 'delete' as const }, 1],
  ])('no pasa a la cola %s', async (_case, data, options, queued) => {
    await seedOrphan('suelto', data)

    const result = await run(fakeStore([anchor, listed('suelto')]), options)

    // En simulación `queued` cuenta lo que habría pasado a la cola.
    expect(result).toEqual({ found: 1, queued })
    expect(await db.uploadedFile.count()).toBe(0)
    expect(await orphanKeys()).toEqual(['suelto'])
  })

  it('el segundo día conserva firstSeenAt y keep, y quita los que ya no son candidatos', async () => {
    await run(fakeStore([anchor, listed('sigue'), listed('protegido'), listed('deja-de-serlo')]))
    await db.orphanFile.update({ where: { key: 'protegido' }, data: { keep: true } })
    await reference('deja-de-serlo')

    await run(fakeStore([anchor, listed('sigue'), listed('protegido'), listed('deja-de-serlo')]), {
      at: inDays(1),
    })

    expect(await db.orphanFile.findMany({
      select: { key: true, keep: true, firstSeenAt: true, lastSeenAt: true }, orderBy: { key: 'asc' },
    })).toEqual([
      { key: 'protegido', keep: true, firstSeenAt: now, lastSeenAt: inDays(1) },
      { key: 'sigue', keep: false, firstSeenAt: now, lastSeenAt: inDays(1) },
    ])
  })

  it('una marca keep no se pierde aunque el archivo falte en un listado', async () => {
    await seedOrphan('protegido', { keep: true })
    await seedOrphan('desaparecido')

    await run(fakeStore([anchor]))

    expect(await orphanKeys()).toEqual(['protegido'])
    expect(await db.orphanFile.findFirst()).toMatchObject({ keep: true, lastSeenAt: daysAgo(1) })
  })

  it('pasa como máximo 50 por ejecución', async () => {
    const keys = Array.from({ length: 60 }, (_, i) => `suelto-${String(i).padStart(2, '0')}`)
    const files = fakeStore([anchor, ...keys.map(key => listed(key))])

    await run(files)
    const result = await run(files, { at: inDays(7) })

    expect(result).toEqual({ found: 60, queued: 50 })
    expect(await db.uploadedFile.count()).toBe(50)
    expect(await db.orphanFile.count()).toBe(10)
  })

  it('reúne todas las páginas antes de escribir', async () => {
    const keys = Array.from({ length: 2_500 }, (_, i) => `suelto-${i}`)
    const files = fakeStore([...keys.map(key => listed(key)), anchor])

    expect(await run(files)).toEqual({ found: 2_500, queued: 0 })

    expect(files.listFiles.mock.calls.map(([opts]) => opts)).toEqual([
      { limit: 1_000, offset: 0 }, { limit: 1_000, offset: 1_000 }, { limit: 1_000, offset: 2_000 },
    ])
  })

  it('con el listado máximo no supera el límite de parámetros de la base', async () => {
    const keys = Array.from({ length: 19_999 }, (_, i) => `suelto-${i}`)
    const all = fakeStore([anchor, ...keys.map(key => listed(key))])
    const unnamed = fakeStore([anchor, ...keys.map(key => listed(key, { name: 'nonprod__foto.png' }))])

    expect(await run(all)).toEqual({ found: 19_999, queued: 0 })
    expect(await run(all, { at: inDays(7) })).toEqual({ found: 19_999, queued: 50 })
    // Todo el inventario sobra a la vez: primero porque falta en el listado, luego estando listado.
    expect(await run(fakeStore([anchor]), { at: inDays(8) })).toEqual({ found: 0, queued: 0 })
    expect(await db.orphanFile.count()).toBe(0)
    await run(all, { at: inDays(9) })
    expect(await run(unnamed, { at: inDays(10) })).toEqual({ found: 0, queued: 0 })
    expect(await db.orphanFile.count()).toBe(0)
  }, 120_000)

  it('acepta que aparezca justo la mitad de las referencias', async () => {
    await reference('ausente')

    expect(await run(fakeStore([anchor, listed('suelto')]))).toEqual({ found: 1, queued: 0 })
  })

  const page = (files: Listed[], hasMore: boolean) => ({ files, hasMore })

  it.each([
    ['la base está vacía', 'no_references', async () => {
      await db.configuration.deleteMany()
    }],
    ['solo aparece un tercio de las referencias', 'reference_mismatch', async () => {
      await reference('ausente-1', 'ausente-2')
    }],
    ['listFiles lanza', 'files_unavailable', async (files: ReturnType<typeof fakeStore>) => {
      files.listFiles.mockRejectedValue(new Error('sin servicio'))
    }],
    ['listFiles lanza en la segunda página', 'files_unavailable', async (files: ReturnType<typeof fakeStore>) => {
      files.listFiles.mockResolvedValueOnce(page([anchor, listed('suelto')], true))
        .mockRejectedValue(new Error('sin servicio'))
    }],
    ['llega una página vacía con hasMore', 'listing_incomplete', async (files: ReturnType<typeof fakeStore>) => {
      files.listFiles.mockResolvedValueOnce(page([anchor, listed('suelto')], true))
        .mockResolvedValue(page([], true))
    }],
    ['hay más de 20 páginas', 'listing_incomplete', async (files: ReturnType<typeof fakeStore>) => {
      files.listFiles.mockResolvedValue(page([anchor, listed('suelto')], true))
    }],
    ['hay una URL que no sabe interpretar', 'unparsed_url', async () => {
      await createConfiguration({ imageUrl: 'https://example.com/x.jpg', croppedImageUrl: null })
    }],
  ])('si %s no cambia ni el inventario ni la cola', async (_case, errorCode, arrange) => {
    await seedOrphan('suelto')
    await seedOrphan('antiguo')
    await queue(['en-cola'])
    const files = fakeStore([anchor, listed('suelto'), listed('nuevo')])
    await arrange(files)
    const orphans = await db.orphanFile.findMany({ orderBy: { key: 'asc' } })
    const uploaded = await db.uploadedFile.findMany()

    const result = await run(files)

    expect(result).toEqual({ found: 0, queued: 0, errorCode })
    expect(await db.orphanFile.findMany({ orderBy: { key: 'asc' } })).toEqual(orphans)
    expect(await db.uploadedFile.findMany()).toEqual(uploaded)
    expect(files.listFiles.mock.calls.length).toBeLessThanOrEqual(20)
  })

  it('con el plazo agotado no lista ni escribe', async () => {
    await seedOrphan('suelto')
    const files = fakeStore([anchor, listed('suelto')])

    const result = await reconcileOrphans({
      ...context(), deadline: Date.now() - 1, orphanMode: 'delete', files,
    })

    expect(result).toEqual({ found: 0, queued: 0, errorCode: 'budget_exhausted' })
    expect(files.listFiles).not.toHaveBeenCalled()
    expect(await db.uploadedFile.count()).toBe(0)
  })

  it('con solo imágenes de muestra avisa con no_references y no cambia nada', async () => {
    await db.configuration.deleteMany()
    await createConfiguration({ imageUrl: '/samples/case-1.png', croppedImageUrl: '/samples/case-1.png' })
    await seedOrphan('suelto')
    await queue(['en-cola'])
    const orphans = await db.orphanFile.findMany()
    const uploaded = await db.uploadedFile.findMany()

    const result = await run(fakeStore([listed('suelto'), listed('nuevo')]))

    expect(result).toEqual({ found: 0, queued: 0, errorCode: 'no_references' })
    expect(await db.orphanFile.findMany()).toEqual(orphans)
    expect(await db.uploadedFile.findMany()).toEqual(uploaded)
  })

  it('si el plazo corta el listado anota budget_exhausted y no cambia nada', async () => {
    await seedOrphan('suelto')
    const orphans = await db.orphanFile.findMany()
    const files = fakeStore()
    files.listFiles.mockImplementationOnce(async () => {
      expireDeadline()
      return page([anchor, listed('nuevo')], true)
    })

    const result = await run(files)

    expect(result).toEqual({ found: 0, queued: 0, errorCode: 'budget_exhausted' })
    expect(files.listFiles).toHaveBeenCalledTimes(1)
    expect(await db.orphanFile.findMany()).toEqual(orphans)
    expect(await db.uploadedFile.count()).toBe(0)
  })

  it.each(['delete', 'dry-run'] as const)(
    'con el plazo vencido justo antes de la cola guarda el inventario y no encola (%s)', async mode => {
      await seedOrphan('suelto')
      // La consulta del inventario es la última antes de decidir el paso a la cola.
      const racing = racingDb('OrphanFile', async () => expireDeadline())

      const result = await reconcileOrphans({
        ...context(mode), db: racing, orphanMode: mode,
        files: fakeStore([anchor, listed('suelto'), listed('nuevo')]),
      })

      expect(result).toEqual({ found: 2, queued: 0, errorCode: 'budget_exhausted' })
      expect(await orphanKeys()).toEqual(['nuevo', 'suelto'])
      expect(await db.uploadedFile.count()).toBe(0)
    },
  )

  it('no encola un archivo que gana una referencia mientras corre la fase', async () => {
    await seedOrphan('suelto')
    const racing = racingDb('Configuration', async call => {
      if (call === 1) await reference('suelto')
    })

    const result = await reconcileOrphans({
      ...context(), db: racing, orphanMode: 'delete', files: fakeStore([anchor, listed('suelto')]),
    })

    expect(result.queued).toBe(0)
    expect(await db.uploadedFile.count()).toBe(0)
  })

  it('no encola un archivo que el propietario marca con keep mientras corre la fase', async () => {
    await seedOrphan('suelto')
    const racing = racingDb('OrphanFile', () =>
      db.orphanFile.update({ where: { key: 'suelto' }, data: { keep: true } }))

    const result = await reconcileOrphans({
      ...context(), db: racing, orphanMode: 'delete', files: fakeStore([anchor, listed('suelto')]),
    })

    expect(result.queued).toBe(0)
    expect(await db.uploadedFile.count()).toBe(0)
    expect(await db.orphanFile.findMany()).toMatchObject([{ key: 'suelto', keep: true }])
  })

  it('no escribe claves ni nombres en los registros', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const)
      .map(level => vi.spyOn(console, level).mockImplementation(() => {}))
    await seedOrphan('suelto')

    await run(fakeStore([anchor, listed('suelto')]))

    expect(JSON.stringify(spies.flatMap(spy => spy.mock.calls))).not.toContain('suelto')
  })
})
