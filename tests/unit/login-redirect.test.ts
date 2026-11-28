import { describe, expect, it } from 'vitest'
import { isSafePostLoginRedirect } from '@/lib/auth/login-redirect'

const siteUrl = 'https://site.example'

describe('isSafePostLoginRedirect', () => {
  it.each(['/es/orders', siteUrl + '/es/orders'])('accepts %j', (value) => {
    expect(isSafePostLoginRedirect(value, siteUrl)).toBe(true)
  })

  it.each([
    'https://example.org', '//example.org', '/\\example.org', siteUrl + '.evil.tld',
    'http://site.example', siteUrl + ':444', 'javascript:alert(1)', '/es/\norders',
    siteUrl + '/\norders', 'orders', '',
  ])('rejects %j', (value) => {
    expect(isSafePostLoginRedirect(value, siteUrl)).toBe(false)
  })
})
