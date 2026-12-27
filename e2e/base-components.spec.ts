import type { Page } from '@playwright/test'
import { expect, languages, test } from './fixtures'

const MIN_TARGET = 24

// The gallery only mounts once it is mostly in view, so scroll down until it appears.
async function revealGallery(page: Page) {
  await page.goto('/es', { waitUntil: 'load' })
  const gallery = page.locator('.animate-marquee').first()
  await expect(async () => {
    await page.mouse.wheel(0, 500)
    await expect(gallery).toBeAttached({ timeout: 500 })
  }).toPass({ timeout: 20_000 })
  return gallery
}

const galleryState = (page: Page) =>
  page.locator('.animate-marquee').first().evaluate((column) => ({
    animationName: getComputedStyle(column).animationName,
    transform: getComputedStyle(column).transform,
    // Some cards are display:none at wide breakpoints by design (Reviews className); only rendered cards count.
    cards: Array.from(column.children)
      .filter((card) => card.getClientRects().length > 0)
      .map((card) => getComputedStyle(card).opacity),
  }))

test.describe('review gallery and motion preferences', () => {
  test.describe('with reduced motion', () => {
    test.use({ reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } })

    test('stays still and its cards are fully visible', async ({ page }) => {
      const gallery = await revealGallery(page)
      await expect(gallery).toHaveCSS('animation-name', 'none')
      await expect.poll(async () => {
        const { cards } = await galleryState(page)
        return cards.length > 0 && cards.every((opacity) => opacity === '1')
      }).toBe(true)
      const first = await galleryState(page)
      await page.waitForTimeout(1000)
      const second = await galleryState(page)
      expect(second.transform).toBe(first.transform)
      expect(second.animationName).toBe('none')
    })
  })

  test.describe('without a motion preference', () => {
    test.use({ reducedMotion: 'no-preference', viewport: { width: 1280, height: 800 } })

    test('the gallery scrolls', async ({ page }) => {
      const gallery = await revealGallery(page)
      await expect(gallery).toHaveCSS('animation-name', 'marquee')
      const first = await galleryState(page)
      await page.waitForTimeout(1000)
      const second = await galleryState(page)
      expect(second.transform).not.toBe(first.transform)
    })
  })
})

for (const { locale, browserLocale, common, configure } of languages) {
  test.describe(`error toast (${locale})`, () => {
    test.use({ locale: browserLocale, viewport: { width: 1280, height: 800 } })

    test('the close button is visible without the mouse, named, big enough and works with the keyboard', async ({ page }) => {
      await page.goto(`/${locale}/configure/upload`)
      await page.locator('input[type="file"]').setInputFiles({ name: 'anim.gif', mimeType: 'image/gif', buffer: Buffer.alloc(1024) })
      const title = page.getByText(configure.uploadErrors.unsupportedType.title, { exact: true })
      await expect(title).toBeVisible()
      await page.mouse.move(0, 0)

      const close = page.getByRole('button', { name: common.toast.close, exact: true })
      await expect(close).toBeVisible()
      await expect(close).toHaveCSS('opacity', '1')
      const box = await close.boundingBox()
      // Margen por redondeo del navegador: una vez midió 23,99994 px.
      expect(box!.width).toBeGreaterThanOrEqual(MIN_TARGET - 0.01)
      expect(box!.height).toBeGreaterThanOrEqual(MIN_TARGET - 0.01)

      await close.focus()
      await expect(close).not.toHaveCSS('box-shadow', 'none')
      await page.keyboard.press('Enter')
      await expect(title).toBeHidden()
    })
  })
}
