import enCommon from '../messages/en/common.json'
import esCommon from '../messages/es/common.json'
import { expect, languages, orderSummaryPath, test } from './fixtures'

// Must match the config's baseURL and NEXT_PUBLIC_SERVER_URL; override with E2E_ORIGIN when running on another port.
const ORIGIN = process.env.E2E_ORIGIN ?? 'http://localhost:3100'

async function hreflangs(page: import('@playwright/test').Page) {
  const links = page.locator('link[rel="alternate"][hreflang]')
  // Next.js renders the bare origin without a trailing slash; the URL property normalizes it.
  return links.evaluateAll((nodes) =>
    Object.fromEntries(nodes.map((node) => [node.getAttribute('hreflang'), new URL(node.getAttribute('href')!).href])),
  )
}

async function expectSocialImage(page: import('@playwright/test').Page) {
  const image = page.locator('meta[property="og:image"]')
  await expect(image).toHaveCount(1)
  await expect(page.locator('meta[name="twitter:image"]')).toHaveCount(1)
  const response = await page.request.get((await image.getAttribute('content'))!)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('image/png')
  expect((await response.body()).length).toBeLessThan(300 * 1024)
}

for (const locale of ['es', 'en']) {
  test(`declares hreflang for the home page at /${locale}`, async ({ page }) => {
    await page.goto(`/${locale}`)

    await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(3)
    expect(await hreflangs(page)).toEqual({
      es: `${ORIGIN}/es`,
      en: `${ORIGIN}/en`,
      'x-default': `${ORIGIN}/`,
    })
  })

  test(`declares hreflang for the upload page at /${locale}/configure/upload`, async ({ page }) => {
    await page.goto(`/${locale}/configure/upload`)

    await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(3)
    expect(await hreflangs(page)).toEqual({
      es: `${ORIGIN}/es/configure/upload`,
      en: `${ORIGIN}/en/configure/upload`,
      'x-default': `${ORIGIN}/configure/upload`,
    })
  })
}

test('uses the home title from meta.pages and keeps the description', async ({ page }) => {
  await page.goto('/es')

  await expect(page).toHaveTitle(esCommon.meta.pages.home)
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', esCommon.meta.description)
})

test('does not declare hreflang on a page without its own', async ({ page }) => {
  const response = await page.goto('/es/no-existe')

  expect(response?.status()).toBe(404)
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0)
})

test('serves robots.txt with the sitemap and without crawling the API', async ({ request }) => {
  const response = await request.get('/robots.txt')

  expect(response.status()).toBe(200)
  const body = await response.text()
  expect(body).toContain('Disallow: /api/')
  expect(body).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`)
})

test('serves a sitemap with both languages of the home and upload pages', async ({ request }) => {
  const response = await request.get('/sitemap.xml')

  expect(response.status()).toBe(200)
  const body = await response.text()
  for (const path of ['/es', '/en', '/es/configure/upload', '/en/configure/upload']) {
    expect(body).toContain(`<loc>${ORIGIN}${path}</loc>`)
  }
  expect(body).toContain(`hreflang="en" href="${ORIGIN}/en/configure/upload"`)
  expect(body).toContain(`hreflang="es" href="${ORIGIN}/es/configure/upload"`)
})

for (const { locale, common } of languages) {
  test(`gives the upload page at /${locale} its own title, canonical and social cards`, async ({ page }) => {
    await page.goto(`/${locale}/configure/upload`)

    await expect(page).toHaveTitle(common.meta.pages.upload)
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${ORIGIN}/${locale}/configure/upload`)
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', common.meta.pages.upload)
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', `${ORIGIN}/${locale}/configure/upload`)
    await expectSocialImage(page)
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image')
    await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute('content', common.meta.pages.upload)
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /^index, follow/)
  })

  test(`adds Open Graph and Twitter cards to the home page at /${locale}`, async ({ page }) => {
    await page.goto(`/${locale}`)

    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', common.meta.pages.home)
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${ORIGIN}/${locale}`)
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', `${ORIGIN}/${locale}`)
    expect(await hreflangs(page)).toEqual({
      es: `${ORIGIN}/es`,
      en: `${ORIGIN}/en`,
      'x-default': `${ORIGIN}/`,
    })
    await expectSocialImage(page)
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image')
  })
}

test.describe('noindex on private pages', () => {
  const noindex = /noindex/

  test('marks design and preview', async ({ page, configurationId }) => {
    await page.goto(`/es/configure/design?id=${configurationId}`)
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', noindex)
    await expect(page).toHaveTitle(esCommon.meta.pages.design)

    await page.goto(`/es/configure/preview?id=${configurationId}`)
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', noindex)
    await expect(page).toHaveTitle(esCommon.meta.pages.preview)
    expect(esCommon.meta.pages.preview).not.toBe(esCommon.meta.pages.design)
  })

  test('marks orders and gives it its own title', async ({ page }) => {
    await page.goto('/en/orders')

    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', noindex)
    await expect(page).toHaveTitle(enCommon.meta.pages.orders)
  })

  test('marks the thank-you page and gives it its own title', async ({ page, createUser, signedInAs, createOrder }) => {
    const user = await createUser()
    const order = await createOrder(user, 'usd', { isPaid: true })
    await signedInAs(user)
    await page.goto(orderSummaryPath('es', order.id))

    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', noindex)
    await expect(page).toHaveTitle(esCommon.meta.pages.thankYou)
  })

  test('marks the dashboard and gives it its own title', async ({ page, createUser, signedInAs }) => {
    const id = process.env.ADMIN_USER_ID?.trim()
    if (!id) throw new Error('Missing ADMIN_USER_ID')
    await signedInAs(await createUser({ id }))
    await page.goto('/en/dashboard')

    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', noindex)
    await expect(page).toHaveTitle(enCommon.meta.pages.dashboard)
  })

  test('marks the auth callback', async ({ page }) => {
    await page.goto('/es/auth-callback')

    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', noindex)
  })
})

test.describe('skip link and main landmark', () => {
  for (const { locale, common } of languages) {
    test(`focuses the skip link first and moves focus to the main content at /${locale}`, async ({ page }) => {
      await page.goto(`/${locale}`)
      await page.keyboard.press('Tab')

      const skip = page.getByRole('link', { name: common.skipToContent, exact: true })
      await expect(skip).toBeFocused()
      await expect(skip).toBeVisible()
      await expect(skip).toHaveAttribute('href', '#main-content')

      await page.keyboard.press('Enter')
      await expect(page.locator('main#main-content')).toBeFocused()
    })
  }

  test('keeps the footer outside the main landmark', async ({ page }) => {
    await page.goto('/es')

    await expect(page.locator('main')).toHaveCount(1)
    await expect(page.locator('main#main-content')).toHaveCount(1)
    await expect(page.locator('main footer')).toHaveCount(0)
    await expect(page.locator('footer')).toHaveCount(1)
  })
})
