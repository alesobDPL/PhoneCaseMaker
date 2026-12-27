import { describe, expect, it } from 'vitest'
import { orphanMode, retentionMode } from '@/lib/retention/mode'

function env(values: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return { NODE_ENV: 'test', ...values }
}

const invalid = [undefined, '', 'Delete', ' delete', 'delete ', 'true', 'dry-run']

describe('retentionMode', () => {
  it('borra solo con delete en producción', () => {
    expect(retentionMode(env({ RETENTION_MODE: 'delete', VERCEL_ENV: 'production' }))).toBe('delete')
  })

  it.each(invalid)('simula con RETENTION_MODE=%j', value => {
    expect(retentionMode(env({ RETENTION_MODE: value, VERCEL_ENV: 'production' }))).toBe('dry-run')
  })

  it.each(['preview', 'development', 'Production', '', undefined])('simula con VERCEL_ENV=%j', value => {
    expect(retentionMode(env({ RETENTION_MODE: 'delete', VERCEL_ENV: value }))).toBe('dry-run')
  })
})

describe('orphanMode', () => {
  const production = { RETENTION_MODE: 'delete', RETENTION_ORPHANS: 'delete', VERCEL_ENV: 'production' }

  it('borra solo con los dos interruptores en producción', () => {
    expect(orphanMode(env(production))).toBe('delete')
  })

  it.each(invalid)('simula con RETENTION_ORPHANS=%j', value => {
    expect(orphanMode(env({ ...production, RETENTION_ORPHANS: value }))).toBe('dry-run')
  })

  it.each(invalid)('simula si RETENTION_MODE=%j', value => {
    expect(orphanMode(env({ ...production, RETENTION_MODE: value }))).toBe('dry-run')
  })

  it.each(['preview', undefined])('simula con VERCEL_ENV=%j', value => {
    expect(orphanMode(env({ ...production, VERCEL_ENV: value }))).toBe('dry-run')
  })
})
