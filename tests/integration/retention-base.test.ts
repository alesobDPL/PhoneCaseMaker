import { readFile } from 'node:fs/promises'
import { beforeEach, describe, expect, it } from 'vitest'
import { FILE_GRACE_MS } from '@/config/retention'
import { db } from '@/db'
import { loadReferencedKeys, markFilesForDeletion, type MarkedFile } from '@/lib/retention/file-queue'
import { createConfiguration, createOrder, resetDb } from '../helpers/db'

beforeEach(resetDb)

const old = new Date('2026-01-01T00:00:00Z')
const now = new Date('2026-06-01T00:00:00Z')
const due = new Date(now.getTime() + FILE_GRACE_MS)

function mark(files: MarkedFile[]) {
  return db.$transaction(tx => markFilesForDeletion(tx, files, now))
}

describe('migración de retención', () => {
  it('el relleno copia createdAt en updatedAt', async () => {
    const { id } = await createConfiguration({ createdAt: old })
    const migration = await readFile(
      'prisma/migrations/20261228120000_retention_and_indexes/migration.sql', 'utf8',
    )
    const block = /^-- BACKFILL START\r?\n([\s\S]*?)^-- BACKFILL END\r?$/m.exec(migration)
    expect(block).not.toBeNull()
    for (const sql of block![1].split(';').map(sql => sql.trim()).filter(Boolean)) {
      await db.$executeRawUnsafe(sql)
    }

    expect((await db.configuration.findUniqueOrThrow({ where: { id } })).updatedAt).toEqual(old)
  })

  it('updateMany sobre Configuration renueva updatedAt', async () => {
    const { id } = await createConfiguration({ updatedAt: old })

    await db.configuration.updateMany({ where: { id }, data: { color: 'blue' } })

    const { updatedAt } = await db.configuration.findUniqueOrThrow({ where: { id } })
    expect(updatedAt.getTime()).toBeGreaterThan(old.getTime())
  })

  it('crea los índices de la spec', async () => {
    const indexes = await db.$queryRaw<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
    `

    expect(indexes.map(index => index.indexname)).toEqual(expect.arrayContaining([
      'Configuration_createdAt_idx',
      'Configuration_updatedAt_idx',
      'Order_userId_isPaid_createdAt_idx',
      'Order_configurationId_idx',
      'Order_isPaid_updated_idx',
      'UploadedFile_ownerTokenHash_createdAt_idx',
      'UploadedFile_userId_createdAt_idx',
      'UploadedFile_createdAt_idx',
      'UploadedFile_deleteAfter_idx',
    ]))
  })
})

describe('markFilesForDeletion', () => {
  it('crea la fila con el createdAt recibido y la espera de gracia', async () => {
    await mark([{ url: 'https://utfs.io/f/nueva', createdAt: old }])

    expect(await db.uploadedFile.findMany()).toEqual([
      { key: 'nueva', ownerTokenHash: null, userId: null, createdAt: old, deleteAfter: due, attempts: 0 },
    ])
  })

  it('al marcar una clave ya registrada conserva su createdAt, dueño e intentos', async () => {
    const registered = {
      key: 'previa', ownerTokenHash: 'hash', userId: 'usuario', createdAt: old, attempts: 2,
    }
    await db.uploadedFile.create({ data: registered })

    await mark([{ url: 'https://utfs.io/f/previa', createdAt: now }])

    expect(await db.uploadedFile.findMany()).toEqual([{ ...registered, deleteAfter: due }])
  })

  it('ignora nulos, muestras y URL que no sabe interpretar; no duplica claves', async () => {
    await mark([
      { url: null, createdAt: old },
      { url: '/samples/case-1.jpg', createdAt: old },
      { url: 'https://example.com/case.jpg', createdAt: old },
      { url: 'https://utfs.io/f/repetida', createdAt: old },
      { url: 'https://miapp.ufs.sh/f/repetida', createdAt: now },
    ])

    expect(await db.uploadedFile.findMany({ select: { key: true, createdAt: true } }))
      .toEqual([{ key: 'repetida', createdAt: old }])
  })
})

describe('loadReferencedKeys', () => {
  it('reúne las claves de diseños y pedidos y cuenta las URL no interpretables', async () => {
    const configuration = await createConfiguration({
      imageUrl: 'https://utfs.io/f/diseno', croppedImageUrl: 'https://miapp.ufs.sh/f/recorte',
    })
    await createOrder({
      configurationId: configuration.id,
      imageUrl: 'https://utfs.io/f/pedido',
      croppedImageUrl: 'https://example.com/roto.jpg',
    })
    await createConfiguration({ imageUrl: '/samples/case-1.jpg', croppedImageUrl: null })
    await createConfiguration({ imageUrl: 'no es una url', croppedImageUrl: null })

    expect(await loadReferencedKeys(db)).toEqual({
      keys: new Set(['diseno', 'recorte', 'pedido']),
      unparsed: 2,
    })
  })
})

describe('resetDb', () => {
  it('vacía las tablas de retención', async () => {
    await db.uploadedFile.create({ data: { key: 'archivo' } })
    await db.orphanFile.create({
      data: { key: 'suelto', name: 'foto.png', size: 1, uploadedAt: old, firstSeenAt: now, lastSeenAt: now },
    })
    await db.retentionRun.create({ data: { mode: 'dry-run', orphanMode: 'dry-run', startedAt: now } })

    await resetDb()

    expect(await db.uploadedFile.count()).toBe(0)
    expect(await db.orphanFile.count()).toBe(0)
    expect(await db.retentionRun.count()).toBe(0)
  })
})
