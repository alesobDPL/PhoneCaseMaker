import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/auth/[kindeAuth]/route'

const sdk = vi.hoisted(() => vi.fn())
vi.mock('@kinde-oss/kinde-auth-nextjs/server', () => ({ handleAuth: () => sdk }))

const siteUrl = 'https://site.example'
function request(action: string, ...redirects: string[]) {
  const url = new URL('/api/auth/' + action, siteUrl)
  for (const redirect of redirects) url.searchParams.append('post_login_redirect_url', redirect)
  return GET(new NextRequest(url), { params: Promise.resolve({ kindeAuth: action }) })
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SERVER_URL', siteUrl)
  sdk.mockReset().mockResolvedValue(new Response(null, { status: 302 }))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('Kinde route', () => {
  it.each(['login', 'register', 'create_org'])('rejects external redirects before %s', async (action) => {
    expect((await request(action, 'https://example.org')).status).toBe(400)
    expect(sdk).not.toHaveBeenCalled()
  })

  it('rejects an unsafe redirect among repeated query parameters', async () => {
    expect((await request('login', '/es/orders', '//example.org')).status).toBe(400)
    expect(sdk).not.toHaveBeenCalled()
  })

  it('delegates login with a relative redirect to the SDK', async () => {
    expect((await request('login', '/es/orders')).status).toBe(302)
    expect(sdk).toHaveBeenCalledTimes(1)
  })

  it.each(['response', 'exception'])('sanitizes a callback failure (%s)', async (failure) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const detail = 'internal callback detail'
    if (failure === 'exception') sdk.mockRejectedValueOnce(new Error(detail))
    else sdk.mockResolvedValueOnce(Response.json({ error: detail }, { status: 503 }))
    const response = await request('kinde_callback')
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'auth_failed' })
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('preserves successful callbacks and unrelated SDK responses', async () => {
    for (const action of ['kinde_callback', 'logout']) {
      const response = Response.redirect(siteUrl)
      sdk.mockResolvedValueOnce(response)
      expect(await request(action, 'https://example.org')).toBe(response)
    }
  })
})
