import { createHash } from 'node:crypto'
import enCommon from '../messages/en/common.json'
import en from '../messages/en/configure.json'
import esCommon from '../messages/es/common.json'
import es from '../messages/es/configure.json'
import { isValidOwnerToken, OWNER_COOKIE } from '../src/lib/configurations/owner-cookie'
import type { Page, Route } from '@playwright/test'
import { expect, test } from './fixtures'

test.use({ locale: 'en-US' })

test('issues a guest cookie on entry and preserves it across configurator languages', async ({ context, page }) => {
  await page.goto('/configure/upload')
  const cookie = (await context.cookies()).find(({ name }) => name === OWNER_COOKIE)
  expect(isValidOwnerToken(cookie?.value)).toBe(true)
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' })
  await page.goto('/es/configure/upload')
  const nextCookie = (await context.cookies()).find(({ name }) => name === OWNER_COOKIE)
  expect(nextCookie?.value === cookie?.value).toBe(true)
})

test.describe('Spanish configurator', () => {
  test.use({ locale: 'es-CL' })

  test('upload page renders the dropzone', async ({ page }) => {
    await page.goto('/es/configure/upload')

    await expect(page.getByText(es.upload.clickToUpload, { exact: true })).toBeVisible()
    await expect(page.getByText(es.upload.orDragAndDrop)).toBeVisible()
    await expect(page.locator('input[type="file"]')).toHaveAttribute('accept', /image\/png/)
  })

  test('preview displays the CLP total without decimals', async ({ page, context, baseURL, configurationId }) => {
    await context.addCookies([{ name: 'CURRENCY', value: 'clp', url: new URL('/', baseURL).href }])
    await page.goto(`/es/configure/preview?id=${configurationId}`)

    const total = page.getByText(es.preview.orderTotal, { exact: true }).locator('..')
    await expect(total).toContainText('21.970')
    await expect(total).not.toContainText(',00')
    await expect(page.getByText(es.preview.chargedIn.replace('{currency}', 'CLP'))).toBeVisible()
  })
})

test('preview displays the EUR total and checkout currency', async ({ page, context, baseURL, configurationId }) => {
  await context.addCookies([{ name: 'CURRENCY', value: 'eur', url: new URL('/', baseURL).href }])
  await page.goto(`/en/configure/preview?id=${configurationId}`)

  const total = page.getByText(en.preview.orderTotal, { exact: true }).locator('..')
  await expect(total).toContainText('21.00')
  await expect(page.getByText(en.preview.chargedIn.replace('{currency}', 'EUR'))).toBeVisible()
  await expect(page.getByText(en.options.material.polycarbonate, { exact: true })).toBeVisible()
})

test('upload page shows an error and resets the dropzone after a failed upload', async ({ page }) => {
  await page.route(/\/api\/uploadthing(?:\?|$)/, async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({ status: 500, json: { message: 'Internal upload error' } })
    } else {
      await route.fallback()
    }
  })

  await page.goto('/en/configure/upload')
  await page.locator('input[type="file"]').setInputFiles({
    name: 'image.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==',
      'base64',
    ),
  })

  await expect(page.getByText(en.uploadErrors.generic.title, { exact: true })).toBeVisible()
  await expect(page.getByText(en.upload.clickToUpload, { exact: true })).toBeVisible()
})

const languages = [
  { locale: 'es', browserLocale: 'es-CL', common: esCommon, configure: es },
  { locale: 'en', browserLocale: 'en-US', common: enCommon, configure: en },
]

for (const { locale, browserLocale, common, configure } of languages) {
  test.describe(`${locale} demo banner and login modal`, () => {
    test.use({ locale: browserLocale })

    test('home shows demo banner with test card when DEMO_MODE', async ({ page }) => {
      test.skip(process.env.DEMO_MODE !== 'true', 'Requires DEMO_MODE=true')
      await page.goto(`/${locale}`)

      const banner = page.getByRole('complementary', { name: common.demoBanner.ariaLabel })
      await expect(banner).toBeVisible()
      await expect(banner).toContainText(common.demoBanner.message.replace(/<\/?(?:label|card)>/g, ''))
      await expect(banner.getByRole('link', { name: common.demoBanner.dashboardLink }))
        .toHaveAttribute('href', `/${locale}/dashboard`)
    })

    test('preview without session opens the login modal', async ({ page, configurationId }) => {
      await page.goto(`/${locale}/configure/preview?id=${configurationId}`)

      await expect(page.getByRole('heading', {
        name: configure.preview.title.replace('{model}', 'iPhone 15'),
      })).toBeVisible()
      await page.getByRole('button', { name: configure.preview.checkout }).click()
      const dialog = page.getByRole('dialog', { name: common.loginModal.title })
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText(common.loginModal.description.replace(/<\/?saved>/g, ''))
      await expect.poll(() => page.evaluate(() => localStorage.getItem('configurationId')))
        .toBe(configurationId)
    })
  })
}

for (const { locale, browserLocale, configure } of languages) {
  test.describe(`${locale} preview`, () => {
    test.use({ locale: browserLocale })

    test('has one h1 with the model and sends no internal data to the browser', async ({ page, configurationId }) => {
      const response = await page.goto(`/${locale}/configure/preview?id=${configurationId}`)
      const html = await response!.text()
      const hash = createHash('sha256').update(process.env.E2E_CONFIG_OWNER_TOKEN!).digest('hex')
      expect(html).not.toContain('guestTokenHash')
      expect(html).not.toContain(hash)
      expect(html).not.toContain('userId')

      const heading = page.getByRole('heading', { level: 1 })
      await expect(heading).toHaveCount(1)
      await expect(heading).toHaveText(configure.preview.title.replace('{model}', 'iPhone 15'))
    })

    test('sends the design back to the configurator when it is incomplete', async ({ page, prisma }) => {
      const token = process.env.E2E_CONFIG_OWNER_TOKEN!
      const { id } = await prisma.configuration.create({
        data: {
          guestTokenHash: createHash('sha256').update(token).digest('hex'),
          width: 500,
          height: 500,
          imageUrl: '/samples/case-2.png',
          croppedImageUrl: null,
          model: 'iphone15',
          color: 'black',
          material: 'polycarbonate',
          finish: 'textured',
        },
      })
      try {
        await page.context().addCookies([{
          name: OWNER_COOKIE, value: token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax',
        }])
        await page.goto(`/${locale}/configure/preview?id=${id}`)
        await expect(page).toHaveURL(new RegExp(`/${locale}/configure/design\\?id=${id}$`))
      } finally {
        await prisma.configuration.delete({ where: { id } })
      }
    })

    test('blocks a double click on checkout, shows the wait and recovers from a failure', async ({
      page, configurationId, createUser, signedInAs,
    }) => {
      await signedInAs(await createUser())
      const held: Route[] = []
      await page.route(/\/configure\/preview/, route => {
        const request = route.request()
        if (request.method() === 'POST' && request.headers()['next-action']) held.push(route)
        else void route.fallback()
      })
      await page.goto(`/${locale}/configure/preview?id=${configurationId}`)

      const checkout = page.getByRole('button', { name: configure.preview.checkout })
      await checkout.evaluate((button: HTMLButtonElement) => { button.click(); button.click() })

      await expect(checkout).toBeDisabled()
      await expect(checkout).toHaveAttribute('aria-busy', 'true')
      await expect(page.locator('p[role="status"]')).toHaveText(configure.preview.redirecting)
      await expect.poll(() => held.length).toBe(1)
      await page.waitForTimeout(500)
      expect(held).toHaveLength(1)

      await held[0].abort('failed')
      await expect(page.getByText(configure.checkoutErrors.stripe_error.title, { exact: true })).toBeVisible()
      await expect(checkout).toBeEnabled()
      await expect(checkout).toHaveAttribute('aria-busy', 'false')
      await expect(page.locator('p[role="status"]')).toBeEmpty()
    })
  })
}

test.describe('preview confetti', () => {
  const particles = (page: Page) => page.getByTestId('confetti').locator('div > div')

  test.describe('with reduced motion', () => {
    test.use({ reducedMotion: 'reduce' })

    test('creates no particles', async ({ page, configurationId }) => {
      await page.goto(`/en/configure/preview?id=${configurationId}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await page.waitForTimeout(800)
      await expect(particles(page)).toHaveCount(0)
    })
  })

  test.describe('without a motion preference', () => {
    test.use({ reducedMotion: 'no-preference' })

    test('creates particles', async ({ page, configurationId }) => {
      await page.goto(`/en/configure/preview?id=${configurationId}`)
      await expect.poll(() => particles(page).count()).toBeGreaterThan(0)
    })
  })
})
