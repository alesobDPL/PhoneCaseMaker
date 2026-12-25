import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/csp-report/route'

const LIMIT = 16 * 1024

function post(body: string, contentType = 'application/csp-report') {
  return POST(new Request('http://localhost/api/csp-report', {
    method: 'POST', headers: { 'content-type': contentType }, body,
  }))
}

function legacy(report: Record<string, unknown>) {
  return JSON.stringify({ 'csp-report': report })
}

describe('csp report endpoint', () => {
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined) })
  afterEach(() => vi.restoreAllMocks())

  it('accepts application/csp-report and logs only the directive and blocked origin', async () => {
    const response = await post(legacy({
      'document-uri': 'https://shop.example/es/cart?session=secret',
      referrer: 'https://shop.example/private?x=1',
      'violated-directive': "script-src 'self' https://js.stripe.com",
      'effective-directive': 'script-src-elem',
      'blocked-uri': 'https://evil.example/path/x.js?token=abc123',
      'source-file': 'https://shop.example/app.js?user=1',
      'original-policy': "default-src 'self'",
    }))

    expect(response.status).toBe(204)
    expect(await response.text()).toBe('')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('CSP violation', {
      directive: 'script-src-elem', blocked: 'https://evil.example',
    })
    const logged = JSON.stringify(warn.mock.calls)
    for (const secret of ['token', 'abc123', 'session', 'secret', 'private', 'app.js', 'user=1', '/path'])
      expect(logged).not.toContain(secret)
  })

  it('accepts application/reports+json (list of reports)', async () => {
    const response = await post(JSON.stringify([
      {
        type: 'csp-violation', url: 'https://shop.example/en?x=1',
        body: {
          effectiveDirective: 'img-src', blockedURL: 'https://cdn.example/a.png?sig=zzz',
          sourceFile: 'https://shop.example/x.js?y=1', documentURL: 'https://shop.example/en?x=1',
        },
      },
      { type: 'deprecation', body: { id: 'x' } },
    ]), 'application/reports+json')

    expect(response.status).toBe(204)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('CSP violation', { directive: 'img-src', blocked: 'https://cdn.example' })
    expect(JSON.stringify(warn.mock.calls)).not.toContain('zzz')
  })

  it.each(['inline', 'eval', 'data', 'blob'])('logs the %s keyword as is', async keyword => {
    expect((await post(legacy({ 'violated-directive': 'script-src', 'blocked-uri': keyword }))).status).toBe(204)
    expect(warn).toHaveBeenCalledWith('CSP violation', { directive: 'script-src', blocked: keyword })
  })

  it('reduces data: and blob: URIs to their scheme and falls back to the violated directive', async () => {
    expect((await post(legacy({
      'violated-directive': "img-src 'self' data:", 'blocked-uri': 'data:image/png;base64,AAAA',
    }))).status).toBe(204)
    expect(warn).toHaveBeenCalledWith('CSP violation', { directive: 'img-src', blocked: 'data' })
  })

  it('returns 413 when the body is larger than the limit', async () => {
    const response = await post(legacy({ 'blocked-uri': 'inline', pad: 'x'.repeat(LIMIT) }))
    expect(response.status).toBe(413)
    expect(await response.text()).toBe('')
    expect(warn).not.toHaveBeenCalled()
  })

  it('accepts a body just under the limit', async () => {
    const base = legacy({ 'violated-directive': 'script-src', 'blocked-uri': 'inline', pad: '' })
    const pad = 'x'.repeat(LIMIT - base.length)
    expect((await post(legacy({ 'violated-directive': 'script-src', 'blocked-uri': 'inline', pad }))).status).toBe(204)
  })

  it.each([
    ['not json', '{nope'],
    ['empty body', ''],
    ['a scalar', '42'],
    ['an object without a report', '{"hello":"world"}'],
    ['a report without a directive', '{"csp-report":{"blocked-uri":"inline"}}'],
    ['an empty list', '[]'],
  ])('returns 400 for %s without echoing the content', async (_, body) => {
    const response = await post(body)
    expect(response.status).toBe(400)
    expect(await response.text()).not.toContain('world')
    expect(warn).not.toHaveBeenCalled()
  })

  it('does not log unusual directives or origins verbatim', async () => {
    expect((await post(legacy({
      'violated-directive': 'script-src\nforged log line', 'blocked-uri': 'weird value with spaces',
    }))).status).toBe(204)
    const logged = JSON.stringify(warn.mock.calls)
    expect(logged).not.toContain('forged')
    expect(logged).not.toContain('spaces')
  })
})
