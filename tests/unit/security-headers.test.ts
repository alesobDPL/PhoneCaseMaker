import { describe, expect, it } from 'vitest'
import nextConfig from '../../next.config.mjs'
import { securityHeaders } from '../../src/config/security-headers.mjs'

describe('security headers', () => {
  it('sends the required headers on every path and disables X-Powered-By', async () => {
    expect(nextConfig.poweredByHeader).toBe(false)
    expect(await nextConfig.headers?.()).toContainEqual({ source: '/:path*', headers: securityHeaders })
    expect(Object.fromEntries(securityHeaders.map(({ key, value }) => [key, value]))).toEqual({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
      'Content-Security-Policy-Report-Only': expect.any(String),
      'Reporting-Endpoints': 'csp-endpoint="/api/csp-report"',
      'Report-To': JSON.stringify({
        group: 'csp-endpoint',
        max_age: 10886400,
        endpoints: [{ url: '/api/csp-report' }],
      }),
    })
  })

  it('limits the sources for each CSP directive', () => {
    const policy = securityHeaders.find(({ key }) => key === 'Content-Security-Policy-Report-Only')
    const directives = policy?.value.split(';').map(directive => directive.trim()).filter(Boolean)
    expect(directives).toEqual(expect.arrayContaining([
      "default-src 'self'",
      expect.stringMatching(/^script-src 'self' 'unsafe-inline'(?: 'unsafe-eval')? https:\/\/js\.stripe\.com$/),
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://utfs.io https://*.ufs.sh",
      "connect-src 'self' https://*.uploadthing.com https://utfs.io https://*.ufs.sh https://*.kinde.com https://api.stripe.com",
      'frame-src https://js.stripe.com https://checkout.stripe.com',
      "form-action 'self' https://*.kinde.com https://checkout.stripe.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "object-src 'none'",
    ]))
  })

  it('stays report-only and declares where violations are sent', () => {
    expect(securityHeaders.some(({ key }) => key === 'Content-Security-Policy')).toBe(false)
    const policy = securityHeaders.find(({ key }) => key === 'Content-Security-Policy-Report-Only')
    const directives = policy?.value.split(';').map(directive => directive.trim()).filter(Boolean)
    expect(directives).toContain('report-uri /api/csp-report')
    expect(directives).toContain('report-to csp-endpoint')
  })

  it('keeps exactly the existing directives besides the reporting ones', () => {
    const policy = securityHeaders.find(({ key }) => key === 'Content-Security-Policy-Report-Only')
    const directives = policy?.value.split(';').map(directive => directive.trim()).filter(Boolean)
      .filter(directive => !/^report-(?:uri|to) /.test(directive))
    expect(directives).toEqual([
      "default-src 'self'",
      expect.stringMatching(/^script-src 'self' 'unsafe-inline'(?: 'unsafe-eval')? https:\/\/js\.stripe\.com$/),
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://utfs.io https://*.ufs.sh",
      "connect-src 'self' https://*.uploadthing.com https://utfs.io https://*.ufs.sh https://*.kinde.com https://api.stripe.com",
      'frame-src https://js.stripe.com https://checkout.stripe.com',
      "form-action 'self' https://*.kinde.com https://checkout.stripe.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "object-src 'none'",
    ])
  })
})
