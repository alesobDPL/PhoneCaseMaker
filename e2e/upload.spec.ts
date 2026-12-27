import type { Page, Route } from '@playwright/test'
import { expect, languages, test } from './fixtures'

const MAX_BYTES = 4 * 1024 * 1024
const uploadRequest = /\/api\/uploadthing(?:\?|$)/

const image = (bytes: number, mimeType = 'image/png', name = 'photo.png') => ({
  name,
  mimeType,
  buffer: Buffer.alloc(bytes),
})

// Counts the upload POSTs and answers each one with `answer` (by default a server failure).
async function trackUploads(page: Page, answer: (route: Route) => Promise<void> = route => route.fulfill({ status: 500, json: { message: 'Internal upload error' } })) {
  const posts: string[] = []
  await page.route(uploadRequest, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posts.push(route.request().url())
    return answer(route)
  })
  return posts
}

// Drops several files in the same tick, before React can re-render between them.
async function dropInSameTick(page: Page, zoneName: string, count: number) {
  await page.getByRole('button', { name: zoneName }).evaluate((zone, total) => {
    for (let i = 0; i < total; i++) {
      const transfer = new DataTransfer()
      transfer.items.add(new File([new Uint8Array(16)], `drop-${i}.png`, { type: 'image/png' }))
      zone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    }
  }, count)
}

for (const { locale, browserLocale, configure } of languages) {
  test.describe(`upload page (${locale})`, () => {
    test.use({ locale: browserLocale })

    test.beforeEach(async ({ page }) => {
      await page.goto(`/${locale}/configure/upload`)
    })

    test('has exactly one h1', async ({ page }) => {
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(configure.upload.heading)
    })

    test('the dropzone is named after its visible text and describes the accepted formats', async ({ page }) => {
      const zone = page.getByRole('button', { name: configure.upload.dropzoneAria })

      await expect(zone).toHaveAccessibleName(new RegExp(configure.upload.clickToUpload))
      await expect(zone).toHaveAccessibleDescription(configure.upload.supportedFormats)
    })

    test('the dropzone is a keyboard-reachable button that opens the file picker', async ({ page }) => {
      const zone = page.getByRole('button', { name: configure.upload.dropzoneAria })
      await expect(zone).toBeVisible()

      for (let i = 0; i < 40 && !(await zone.evaluate(element => element === document.activeElement)); i++) {
        await page.keyboard.press('Tab')
      }
      await expect(zone).toBeFocused()
      await expect(zone).not.toHaveCSS('box-shadow', 'none')

      const [byEnter] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')])
      expect(byEnter.isMultiple()).toBe(false)
      const [bySpace] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Space')])
      expect(bySpace.isMultiple()).toBe(false)
    })

    test('rejects a file above 4 MB in the browser and accepts exactly 4 MB', async ({ page }) => {
      const posts = await trackUploads(page)

      await page.locator('input[type="file"]').setInputFiles(image(MAX_BYTES + 1))
      await expect(page.getByText(configure.uploadErrors.tooLarge.title, { exact: true })).toBeVisible()
      await expect(page.getByText(configure.uploadErrors.tooLarge.description, { exact: true })).toBeVisible()
      await page.waitForTimeout(500)
      expect(posts).toHaveLength(0)

      const request = page.waitForRequest(req => uploadRequest.test(req.url()) && req.method() === 'POST')
      await page.locator('input[type="file"]').setInputFiles(image(MAX_BYTES))
      await request
      expect(posts).toHaveLength(1)
    })

    test('rejects an unsupported type and mentions WebP in the description', async ({ page }) => {
      const posts = await trackUploads(page)

      await page.locator('input[type="file"]').setInputFiles(image(1024, 'image/gif', 'anim.gif'))
      await expect(page.getByText(configure.uploadErrors.unsupportedType.title, { exact: true })).toBeVisible()
      await expect(page.getByText(configure.uploadErrors.unsupportedType.description, { exact: true })).toBeVisible()
      expect(configure.uploadErrors.unsupportedType.description).toMatch(/webp/i)
      expect(posts).toHaveLength(0)
    })

    test('a single oversized and unsupported file reports the type first', async ({ page }) => {
      await page.locator('input[type="file"]').setInputFiles(image(MAX_BYTES + 1, 'image/gif', 'big.gif'))
      await expect(page.getByText(configure.uploadErrors.unsupportedType.title, { exact: true })).toBeVisible()
      await expect(page.getByText(configure.uploadErrors.tooLarge.title, { exact: true })).toHaveCount(0)
    })

    test('blocks a second file while uploading, announces progress and recovers after a failure', async ({ page }) => {
      let release!: () => void
      const held = new Promise<void>((resolve) => { release = resolve })
      const posts = await trackUploads(page, async (route) => {
        await held
        await route.fulfill({ status: 500, json: { message: 'Internal upload error' } })
      })
      const zone = page.getByRole('button', { name: configure.upload.dropzoneAria })

      await page.locator('input[type="file"]').setInputFiles(image(1024))
      const status = page.getByRole('status').filter({ hasText: configure.upload.uploading })
      await expect(status).toBeVisible()
      await expect(zone).toHaveAttribute('aria-disabled', 'true')

      // The announcements live outside the element with the button role.
      const progress = page.getByRole('progressbar', { name: configure.upload.progressAria })
      await expect(progress).toBeVisible()
      await expect(progress).toHaveAttribute('aria-valuenow', /^\d+(\.\d+)?$/)
      await expect(zone.getByRole('status')).toHaveCount(0)
      await expect(zone.getByRole('progressbar')).toHaveCount(0)

      // A second file, chosen or dropped, does not create another request.
      await page.locator('input[type="file"]').setInputFiles(image(2048, 'image/png', 'second.png'))
      await dropInSameTick(page, configure.upload.dropzoneAria, 1)
      await page.waitForTimeout(500)
      expect(posts).toHaveLength(1)

      // The browser must not open the dropped file, which would abandon the upload.
      const prevented = await zone.evaluate((element) => {
        const transfer = new DataTransfer()
        transfer.items.add(new File([new Uint8Array(4)], 'x.png', { type: 'image/png' }))
        return !element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
      })
      expect(prevented).toBe(true)

      release()
      await expect(page.getByText(configure.uploadErrors.generic.title, { exact: true })).toBeVisible()
      await expect(zone).not.toHaveAttribute('aria-disabled', 'true')
      await expect(page.getByText(configure.upload.clickToUpload, { exact: true })).toBeVisible()

      const again = page.waitForRequest(req => uploadRequest.test(req.url()) && req.method() === 'POST')
      await page.locator('input[type="file"]').setInputFiles(image(1024, 'image/png', 'retry.png'))
      await again
      expect(posts).toHaveLength(2)
    })

    test('two files dropped in the same tick start only one upload', async ({ page }) => {
      let release!: () => void
      const held = new Promise<void>((resolve) => { release = resolve })
      const posts = await trackUploads(page, async (route) => {
        await held
        await route.fulfill({ status: 500, json: { message: 'Internal upload error' } })
      })

      await dropInSameTick(page, configure.upload.dropzoneAria, 2)
      await expect(page.getByRole('status').filter({ hasText: configure.upload.uploading })).toBeVisible()
      await page.waitForTimeout(500)
      expect(posts).toHaveLength(1)
      release()
    })
  })
}
