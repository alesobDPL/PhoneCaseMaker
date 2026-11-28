import { afterEach, describe, expect, it, vi } from 'vitest'
import { canUpdateOrder, canViewDashboard, getAuthzEnv, isAdmin, type AuthzEnv } from '@/lib/authz'

const admin = { id: 'admin', email: 'admin@example.com', email_verified: false }
const visitor = { id: 'visitor', email: 'visitor@example.com', email_verified: true }
const env: AuthzEnv = { adminUserId: admin.id, adminEmail: admin.email, demoMode: false }
const ownOrder = { userId: visitor.id, isSample: false, isPaid: true }
const otherOrder = { ...ownOrder, userId: 'other' }
const sampleOrder = { ...ownOrder, isSample: true }

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('dashboard permissions (design table 5.3)', () => {
  it('identifies the administrator by ID even when the email changes', () => {
    expect(isAdmin({ ...admin, email: null }, env)).toBe(true)
    expect(isAdmin({ ...visitor, email: admin.email }, env)).toBe(false)
  })

  it('requires a verified matching email when only a fallback email is configured', () => {
    const fallback = { adminEmail: admin.email.toUpperCase(), demoMode: false }
    expect(isAdmin({ ...admin, email_verified: true }, fallback)).toBe(true)
    expect(isAdmin(admin, fallback)).toBe(false)
    expect(isAdmin(visitor, fallback)).toBe(false)
  })

  it('allows the administrator to update paid non-sample orders only', () => {
    expect(isAdmin(admin, env)).toBe(true)
    expect(canViewDashboard(admin, env)).toBe(true)
    expect(canUpdateOrder(admin, ownOrder, env)).toBe(true)
    expect(canUpdateOrder(admin, otherOrder, env)).toBe(true)
    expect(canUpdateOrder(admin, { ...ownOrder, isPaid: false }, env)).toBe(false)
  })

  it('allows a signed-in demo visitor to view the dashboard with read-only orders', () => {
    const demoEnv = { ...env, demoMode: true }
    expect(isAdmin(visitor, demoEnv)).toBe(false)
    expect(canViewDashboard(visitor, demoEnv)).toBe(true)
    expect(canUpdateOrder(visitor, ownOrder, demoEnv)).toBe(false)
    expect(canUpdateOrder(visitor, otherOrder, demoEnv)).toBe(false)
    expect(canUpdateOrder(visitor, sampleOrder, demoEnv)).toBe(false)
  })

  it('rejects a non-admin when demo mode is disabled, including for their own order', () => {
    expect(isAdmin(visitor, env)).toBe(false)
    expect(canViewDashboard(visitor, env)).toBe(false)
    expect(canUpdateOrder(visitor, ownOrder, env)).toBe(false)
    expect(canUpdateOrder(visitor, otherOrder, env)).toBe(false)
  })

  it('never lets an administrator update a sample, even if they own it', () => {
    for (const demoMode of [true, false]) {
      expect(canUpdateOrder(admin, sampleOrder, { ...env, demoMode })).toBe(false)
      expect(canUpdateOrder(admin, { ...sampleOrder, userId: admin.id }, { ...env, demoMode })).toBe(false)
    }
  })

  it('does not consider anyone an administrator when adminEmail is undefined or empty', () => {
    for (const adminEmail of [undefined, '']) {
      const unconfiguredEnv = { adminEmail, demoMode: false }
      for (const user of [admin, visitor, { id: 'missing-email' }, { id: 'null-email', email: null }, { id: 'empty-email', email: '' }]) {
        expect(isAdmin(user, unconfiguredEnv)).toBe(false)
        expect(canViewDashboard(user, unconfiguredEnv)).toBe(false)
        expect(canUpdateOrder(user, { ...ownOrder, userId: user.id }, unconfiguredEnv)).toBe(false)
      }
    }
  })

  it('returns false for every permission when the user is null', () => {
    for (const demoMode of [true, false]) {
      const anonymousEnv = { ...env, demoMode }
      expect(isAdmin(null, anonymousEnv)).toBe(false)
      expect(canViewDashboard(null, anonymousEnv)).toBe(false)
      expect(canUpdateOrder(null, ownOrder, anonymousEnv)).toBe(false)
      expect(canUpdateOrder(null, sampleOrder, anonymousEnv)).toBe(false)
    }
  })
})

describe('getAuthzEnv', () => {
  it('trims ADMIN_USER_ID and enables demo mode only for the exact string true', () => {
    vi.stubEnv('ADMIN_USER_ID', '  admin  ')
    vi.stubEnv('ADMIN_EMAIL', admin.email)
    for (const value of ['true', 'false', 'TRUE', '1', '']) {
      vi.stubEnv('DEMO_MODE', value)
      expect(getAuthzEnv()).toEqual({ adminUserId: admin.id, adminEmail: admin.email, demoMode: value === 'true' })
    }
    vi.stubEnv('ADMIN_EMAIL', undefined)
    vi.stubEnv('ADMIN_USER_ID', '   ')
    vi.stubEnv('DEMO_MODE', undefined)
    expect(getAuthzEnv()).toEqual({ adminUserId: undefined, adminEmail: undefined, demoMode: false })
  })

  it('warns once in production when using the verified email fallback', () => {
    vi.stubEnv('ADMIN_EMAIL', admin.email)
    vi.stubEnv('ADMIN_USER_ID', admin.id)
    vi.stubEnv('NODE_ENV', 'production')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    getAuthzEnv()
    expect(warn).not.toHaveBeenCalled()
    vi.stubEnv('ADMIN_USER_ID', undefined)
    getAuthzEnv()
    getAuthzEnv()
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('ADMIN_EMAIL'))
    expect(warn.mock.calls[0][0]).not.toContain(admin.email)
  })
})
