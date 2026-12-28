import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dynamic, GET, maxDuration } from '@/app/api/health/route'
import { db } from '@/db'
import { retentionHealth } from '@/lib/retention/health'
import { resetDb } from '../helpers/db'

const fakes = vi.hoisted(() => ({
  databaseAccesses: [] as string[],
  queryError: null as Error | null,
}))

// La base es real; se anota cada acceso y se puede hacer fallar la consulta.
vi.mock('@/db', async importOriginal => {
  const { db: real } = await importOriginal<typeof import('@/db')>()
  return {
    db: new Proxy(real, {
      get(target, property) {
        fakes.databaseAccesses.push(String(property))
        if (property === 'retentionRun' && fakes.queryError) {
          const fail = () => Promise.reject(fakes.queryError)
          return { findMany: fail, findFirst: fail }
        }
        return Reflect.get(target, property)
      },
    }),
  }
})

const NOW = new Date('2026-12-27T12:00:00.000Z')
const HOUR = 3_600_000
const STALE = 50 * HOUR
const CACHED = 'public, max-age=0, s-maxage=1800'

type Run = { age: number; finished?: boolean; errorCodes?: string[]; mode?: string }

// `age` son los milisegundos entre el inicio de la ejecución y `now`.
async function createRuns(runs: Run[], now = NOW) {
  await db.retentionRun.createMany({
    data: runs.map(({ age, finished = true, errorCodes = [], mode = 'dry-run' }) => {
      const startedAt = new Date(now.getTime() - age)
      return { mode, orphanMode: mode, startedAt, finishedAt: finished ? startedAt : null, errorCodes }
    }),
  })
}

const request = (query = '') => new Request(`http://localhost/api/health${query}`)

describe('GET /api/health', () => {
  beforeEach(async () => {
    fakes.queryError = null
    await resetDb()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('estado de la limpieza', () => {
    it.each<[string, Run[], 'ok' | 'pending' | 'failing']>([
      ['sin ejecuciones', [], 'pending'],
      ['con una correcta reciente', [{ age: HOUR }], 'ok'],
      ['con solo el aviso no_references', [{ age: HOUR, errorCodes: ['no_references'] }], 'ok'],
      ['con una correcta en simulación', [{ age: HOUR, mode: 'dry-run' }], 'ok'],
      ['con una correcta en delete', [{ age: HOUR, mode: 'delete' }], 'ok'],
      [
        'si la última falló pero hay una correcta dentro de 50 h',
        [{ age: 25 * HOUR }, { age: HOUR, errorCodes: ['unexpected'] }],
        'ok',
      ],
      ['con una correcta de hace exactamente 50 h', [{ age: STALE }], 'ok'],
      ['con una correcta de hace 50 h y 1 ms', [{ age: STALE + 1 }], 'failing'],
      ['con una fallida dentro de 50 h', [{ age: HOUR, errorCodes: ['unexpected'] }], 'pending'],
      ['con una sin terminar dentro de 50 h', [{ age: HOUR, finished: false }], 'pending'],
      [
        'con fallidas y sin terminar, todas dentro de 50 h',
        [{ age: STALE, errorCodes: ['files_unavailable'] }, { age: HOUR, finished: false }],
        'pending',
      ],
      [
        'con una fallida anterior a las 50 h',
        [{ age: STALE + 1, errorCodes: ['unexpected'] }, { age: HOUR, errorCodes: ['unexpected'] }],
        'failing',
      ],
      [
        'con una sin terminar anterior a las 50 h',
        [{ age: STALE + 1, finished: false }, { age: HOUR, finished: false }],
        'failing',
      ],
      [
        'con no_references junto con otro código',
        [{ age: HOUR, errorCodes: ['files_unavailable', 'no_references'] }],
        'pending',
      ],
      [
        'con no_references junto con otro código y una anterior',
        [{ age: STALE + 1 }, { age: HOUR, errorCodes: ['no_references', 'budget_exhausted'] }],
        'failing',
      ],
      ['con un solo día omitido', [{ age: 49 * HOUR }], 'ok'],
      [
        'con dos días seguidos fallidos',
        [
          { age: 73 * HOUR },
          { age: 49 * HOUR, errorCodes: ['unexpected'] },
          { age: 25 * HOUR, errorCodes: ['unexpected'] },
        ],
        'failing',
      ],
    ])('%s: %s', async (_case, runs, expected) => {
      await createRuns(runs)

      expect(await retentionHealth(db, NOW)).toBe(expected)
    })
  })

  it.each<[string, Run[], string]>([
    ['pending', [], '{"database":"ok","retention":"pending"}'],
    ['ok', [{ age: HOUR }], '{"database":"ok","retention":"ok"}'],
    ['failing', [{ age: STALE + HOUR }], '{"database":"ok","retention":"failing"}'],
  ])('responde 200 con %s, el cuerpo exacto y caché de 30 minutos', async (_state, runs, body) => {
    await createRuns(runs, new Date())

    const response = await GET(request())

    expect(response.status).toBe(200)
    expect(await response.text()).toBe(body)
    expect(response.headers.get('cache-control')).toBe(CACHED)
    expect(response.headers.get('content-type')).toBe('application/json')
  })

  it('responde 503 sin revelar el error si la consulta falla', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    fakes.queryError = new Error('no se alcanza db.interno.example:5432')

    const response = await GET(request())
    const body = await response.text()

    expect(response.status).toBe(503)
    expect(body).toBe('{"database":"error","retention":"unknown"}')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(JSON.stringify(Array.from(response.headers))).not.toContain('db.interno')
    expect(log.mock.calls).toEqual([['Health check failed']])
  })

  it.each(['?x=1', '?x=2', '?x'])('responde 400 sin tocar la base con %s', async query => {
    fakes.databaseAccesses.length = 0

    const response = await GET(request(query))

    expect(response.status).toBe(400)
    expect(await response.text()).toBe('')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(fakes.databaseAccesses).toEqual([])
  })

  it('es dinámica y dura como máximo 30 segundos', () => {
    expect(dynamic).toBe('force-dynamic')
    expect(maxDuration).toBe(30)
  })
})
