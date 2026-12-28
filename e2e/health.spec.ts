import { expect, test } from '@playwright/test'

test('health responds without a language redirect and can be cached by the CDN', async ({ request }) => {
  const response = await request.get('/api/health', { maxRedirects: 0 })

  expect(response.status()).toBe(200)
  expect(await response.text()).toContain('"database":"ok"')
  expect(response.headers()['cache-control']).toBe('public, max-age=0, s-maxage=1800')
})

test('health rejects a URL with parameters', async ({ request }) => {
  const response = await request.get('/api/health?x=1', { maxRedirects: 0 })

  expect(response.status()).toBe(400)
  expect(await response.text()).toBe('')
  expect(response.headers()['cache-control']).toBe('no-store')
})
