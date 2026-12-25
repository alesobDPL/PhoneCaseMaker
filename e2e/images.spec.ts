import { expect, test, type Page } from '@playwright/test'

const viewports = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 375, height: 812 },
]

// Images transferred before any scrolling must stay well under this budget (M05).
const IMAGE_BUDGET_BYTES = 800 * 1024

async function measureInitialImages(page: Page, path: string) {
  const pending: Promise<number>[] = []
  page.on('response', (response) => {
    if (response.request().resourceType() !== 'image') return
    pending.push(response.body().then((body) => body.length).catch(() => 0))
  })
  await page.goto(path, { waitUntil: 'load' })
  await page.waitForLoadState('networkidle')
  const sizes = await Promise.all(pending)
  return sizes.reduce((sum, size) => sum + size, 0)
}

for (const viewport of viewports) {
  test.describe(`home images at ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height }, locale: 'es-CL' })

    test('transfers less than 800 KB of images before scrolling', async ({ page }) => {
      const total = await measureInitialImages(page, '/es')
      expect(total).toBeGreaterThan(0)
      expect(total).toBeLessThan(IMAGE_BUDGET_BYTES)
    })

    test('prioritizes only the main image', async ({ page }) => {
      await page.goto('/es', { waitUntil: 'load' })
      await expect(page.locator('link[rel="preload"][as="image"]')).toHaveCount(1)
      // Every other next/image is lazy, so exactly one image loads eagerly.
      await expect(page.locator('img[data-nimg]:not([loading="lazy"])')).toHaveCount(1)
    })

    test('marks the repeated review gallery images as decorative', async ({ page }) => {
      await page.goto('/es', { waitUntil: 'load' })
      const gallery = page.locator('.animate-marquee').first()
      // The gallery only mounts once it is mostly in view, so scroll down until it appears.
      await expect(async () => {
        await page.mouse.wheel(0, 500)
        await expect(gallery).toBeAttached({ timeout: 500 })
      }).toPass({ timeout: 20_000 })
      const images = gallery.locator('img')
      await expect(images.first()).toBeAttached()
      const alts = await images.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('alt')))
      expect(alts.length).toBeGreaterThan(0)
      expect(alts.every((alt) => alt === '')).toBe(true)
    })
  })
}

test('home markup has no div directly inside a list and no Tailwind typos', async ({ page }) => {
  await page.goto('/es', { waitUntil: 'load' })
  await expect(page.locator('ul > div, ol > div')).toHaveCount(0)
  const html = await page.content()
  for (const typo of ['text-7x1', 'fond-bold', 'md_text-6xl', 'max-w-2x1', 'text-green-600}']) {
    expect(html).not.toContain(typo)
  }
})

test('next/image accepts utfs.io and *.ufs.sh remote images', async () => {
  const { default: config } = await import('../next.config.mjs')
  const patterns = (config as { images?: { remotePatterns?: { protocol?: string; hostname: string }[] } })
    .images?.remotePatterns ?? []
  const hostnames = patterns.map((pattern) => pattern.hostname)
  expect(hostnames).toContain('utfs.io')
  expect(hostnames).toContain('*.ufs.sh')
  expect(patterns.every((pattern) => pattern.protocol === 'https')).toBe(true)
})
