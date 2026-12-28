import enHome from '../messages/en/home.json'
import enPrivacy from '../messages/en/privacy.json'
import esHome from '../messages/es/home.json'
import esPrivacy from '../messages/es/privacy.json'
import { expect, languages, test } from './fixtures'

// Must match the config's baseURL and NEXT_PUBLIC_SERVER_URL; override with E2E_ORIGIN when running on another port.
const ORIGIN = process.env.E2E_ORIGIN ?? 'http://localhost:3100'

const privacy = { es: esPrivacy, en: enPrivacy }
const home = { es: esHome, en: enHome }
const removedClaims = {
  es: [/compra verificada/i, /1\.250/, /clientes satisfechos/i],
  en: [/verified purchase/i, /1,250/, /happy customers/i],
}

for (const { locale, common } of languages) {
  test.describe(`/${locale}`, () => {
    test('serves the privacy page with one heading, its own title, canonical and alternates', async ({ page }) => {
      const response = await page.goto(`/${locale}/privacy`)

      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(privacy[locale].title)
      await expect(page).toHaveTitle(common.meta.pages.privacy)
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${ORIGIN}/${locale}/privacy`)
      await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(3)
      const alternates = await page
        .locator('link[rel="alternate"][hreflang]')
        .evaluateAll((nodes) =>
          Object.fromEntries(nodes.map((node) => [node.getAttribute('hreflang'), new URL(node.getAttribute('href')!).href])),
        )
      expect(alternates).toEqual({
        es: `${ORIGIN}/es/privacy`,
        en: `${ORIGIN}/en/privacy`,
        'x-default': `${ORIGIN}/privacy`,
      })
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /^index, follow/)
      await expect(page.getByText(privacy[locale].intro)).toBeVisible()
      await expect(page.getByRole('heading', { level: 2 })).toHaveCount(5)
    })

    test('has a single footer link that opens the privacy page in the active language', async ({ page }) => {
      await page.goto(`/${locale}`)
      const links = page.getByRole('contentinfo').getByRole('link')

      await expect(links).toHaveCount(1)
      await expect(links).toHaveText(common.footer.privacy)
      await expect(links).toHaveAttribute('href', `/${locale}/privacy`)
      await links.click()
      await expect(page).toHaveURL(`${ORIGIN}/${locale}/privacy`)
    })

    test('marks the testimonials as examples and keeps invented figures off the home page', async ({ page }) => {
      await page.goto(`/${locale}`)
      const body = page.locator('body')

      await expect(page.getByText(home[locale].testimonials.disclaimer)).toBeVisible()
      await expect(page.getByText(home[locale].testimonials.sampleReview)).toHaveCount(2)
      await expect(page.getByText(home[locale].hero.sampleRating)).toBeVisible()
      for (const claim of removedClaims[locale]) await expect(body).not.toContainText(claim)
    })

    test('keeps the footer and the privacy page inside a 375 px viewport', async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 812 })
      await page.goto(`/${locale}/privacy`)
      const footer = page.getByRole('contentinfo')
      await footer.scrollIntoViewIfNeeded()

      const overflow = await footer.evaluate((node) => ({
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        footer: node.scrollWidth - node.clientWidth,
        children: Math.max(...[...node.querySelectorAll('*')].map((child) => child.getBoundingClientRect().right)) - window.innerWidth,
      }))
      expect(overflow.page).toBeLessThanOrEqual(0)
      expect(overflow.footer).toBeLessThanOrEqual(0)
      expect(overflow.children).toBeLessThanOrEqual(0)
    })
  })
}
