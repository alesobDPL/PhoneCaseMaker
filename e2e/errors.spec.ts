import { expect, languages, orderSummaryPath, test } from './fixtures'

// Postgres rejects a NUL character in a text value, so the page fails while it loads.
const FAILING_ID = '%00'
const LEAKS = [/digest/i, /prisma/i, /postgres/i, /invalid .*invocation/i, /\bat\s+\S+\s+\(/]

for (const { locale, browserLocale, common, configure } of languages) {
  test.describe(`${locale} load errors`, () => {
    test.use({ locale: browserLocale })

    test('shows its own error screen with the navbar and footer and no technical detail', async ({ page, configurationId }) => {
      await page.goto(`/${locale}/configure/preview?id=${FAILING_ID}`)

      const error = page.getByTestId('page-error')
      await expect(error).toBeVisible()
      await expect(error.getByRole('heading', { level: 1, name: common.error.title })).toBeVisible()
      await expect(error.getByRole('alert')).toHaveText(common.error.description)
      await expect(error.getByRole('button', { name: common.error.retry })).toBeVisible()
      await expect(page.getByRole('banner')).toBeVisible()
      await expect(page.getByRole('contentinfo')).toBeVisible()
      await expect(page.getByTestId('page-loading')).toHaveCount(0)

      const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ')
      for (const leak of LEAKS) expect(text).not.toMatch(leak)
      expect(configurationId).toBeTruthy()
    })

    test('retrying asks for the page again and shows the content once the failure is gone', async ({ page, configurationId }) => {
      let failing = true
      const requested: string[] = []
      const target = (url: URL) =>
        url.pathname === `/${locale}/configure/preview` && url.searchParams.get('id') === configurationId

      // While `failing`, any request for the valid page is answered with the response of the failing one.
      await page.route(target, async route => {
        const url = new URL(route.request().url())
        requested.push(url.searchParams.has('_rsc') ? 'rsc' : 'document')
        if (!failing) return route.fallback()
        url.search = url.search.replace(`id=${configurationId}`, `id=${FAILING_ID}`)
        return route.fulfill({ response: await route.fetch({ url: url.href }) })
      })

      await page.goto(`/${locale}/configure/preview?id=${configurationId}`)
      const error = page.getByTestId('page-error')
      await expect(error).toBeVisible()

      failing = false
      const before = requested.length
      await error.getByRole('button', { name: common.error.retry }).click()

      await expect(page.getByRole('heading', { level: 1, name: configure.preview.title.replace('{model}', 'iPhone 15') })).toBeVisible()
      await expect(page.getByTestId('page-error')).toHaveCount(0)
      expect(requested.length).toBeGreaterThan(before)
    })
  })
}

// Returns the element that starts at `start` (an opening <div>) up to its matching </div>.
function divBlock(html: string, start: number) {
  const tags = /<(\/?)div\b[^>]*>/g
  tags.lastIndex = start
  let depth = 0
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    depth += tag[1] ? -1 : 1
    if (depth === 0) return html.slice(start, tags.lastIndex)
  }
  return html.slice(start)
}

const loadingRoutes = [
  { name: 'design', path: (locale: string, id: string) => `/${locale}/configure/design?id=${id}`, session: false },
  { name: 'preview', path: (locale: string, id: string) => `/${locale}/configure/preview?id=${id}`, session: false },
  { name: 'thank-you', path: (locale: string) => orderSummaryPath(locale, 'loading-check'), session: true },
  { name: 'dashboard', path: (locale: string) => `/${locale}/dashboard`, session: true },
] as const

for (const { locale, browserLocale, common } of languages) {
  test.describe(`${locale} loading states`, () => {
    test.use({ locale: browserLocale })

    for (const route of loadingRoutes) {
      test(`streams an announced loading state for ${route.name}`, async ({ page, configurationId, createUser, signedInAs }) => {
        if (route.session) await signedInAs(await createUser())

        const response = await page.request.get(route.path(locale, configurationId))
        const html = await response.text()
        const opening = html.match(/<[^>]*data-testid="page-loading"[^>]*>/)

        expect(opening, 'page-loading in the streamed HTML').not.toBeNull()
        expect(opening![0]).toContain('role="status"')
        expect(opening![0]).not.toContain('aria-busy')
        expect(divBlock(html, opening!.index!)).toContain(`>${common.loading}</p>`)
      })
    }

    test('removes the loading state when the preview finishes', async ({ page, configurationId }) => {
      await page.goto(`/${locale}/configure/preview?id=${configurationId}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.getByTestId('page-loading')).toHaveCount(0)
    })

    test('keeps showing the sign-in screen to a signed-out visitor on thank-you after loading', async ({ page }) => {
      const response = await page.goto(orderSummaryPath(locale, 'loading-check'))
      expect(response?.ok()).toBe(true)
      await expect(page.getByTestId('thank-you-signed-out')).toBeVisible()
      await expect(page.getByTestId('page-loading')).toHaveCount(0)
    })

    test('keeps showing "not found" to a signed-out visitor on the dashboard after loading', async ({ page }) => {
      await page.goto(`/${locale}/dashboard`)
      await expect(page.getByRole('heading', { level: 1, name: common.notFound.title })).toBeVisible()
      await expect(page.getByTestId('page-loading')).toHaveCount(0)
    })
  })
}
