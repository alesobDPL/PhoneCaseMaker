import { afterEach, describe, expect, it, vi } from 'vitest'
import { isValidOwnerToken, newOwnerToken, OWNER_COOKIE, ownerCookieOptions } from '@/lib/configurations/owner-cookie'

describe('configuration owner cookie', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('generates distinct 32-byte base64url tokens', () => {
    const token = newOwnerToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(token, 'base64url')).toHaveLength(32)
    expect(isValidOwnerToken(token)).toBe(true)
    expect(newOwnerToken()).not.toBe(token)
  })

  it.each([undefined, '', 'abc', 'a'.repeat(44), 'a'.repeat(42) + '/'])(
    'rejects malformed token %#', token => expect(isValidOwnerToken(token)).toBe(false),
  )

  it.each(['production', 'development', 'test'] as const)('sets cookie options in %s', env => {
    vi.stubEnv('NODE_ENV', env)
    expect(OWNER_COOKIE).toBe('CONFIG_OWNER')
    expect(ownerCookieOptions()).toEqual({
      httpOnly: true, secure: env === 'production', sameSite: 'lax', path: '/', maxAge: 2592000,
    })
  })
})
