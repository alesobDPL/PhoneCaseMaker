import { createHash } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { PrismaClient } from '@prisma/client'
import en from '../messages/en/configure.json'
import { expect, test } from './fixtures'

test.use({ locale: 'en-US' })

const { design, options: optionLabels } = en

async function createConfiguration(
  prisma: PrismaClient,
  data: { width: number; height: number },
) {
  const token = process.env.E2E_CONFIG_OWNER_TOKEN!
  return prisma.configuration.create({
    data: {
      guestTokenHash: createHash('sha256').update(token).digest('hex'),
      imageUrl: '/samples/case-2.png',
      ...data,
    },
  })
}

async function open(page: Page, id: string) {
  await page.goto(`/en/configure/design?id=${id}`)
  const image = page.getByAltText(design.uploadedImageAlt, { exact: true })
  await expect(image).toHaveJSProperty('complete', true)
  await expect(image).not.toHaveJSProperty('naturalWidth', 0)
  return {
    canvas: page.getByTestId('design-canvas'),
    frame: page.getByRole('group', { name: design.uploadedImageAlt, exact: true }),
  }
}

async function box(locator: Locator) {
  const result = await locator.boundingBox()
  if (!result) throw new Error('Element has no box')
  return result
}

// Position relative to the canvas, so scrolling the page (focus) does not matter.
async function relativeBox(canvas: Locator, frame: Locator) {
  const [area, image] = await Promise.all([box(canvas), box(frame)])
  return { ...image, x: image.x - area.x, y: image.y - area.y }
}

const viewports = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]
const photos = [
  { name: 'fixture photo', width: 500, height: 500 },
  { name: 'large photo', width: 4000, height: 3000 },
  { name: 'tall photo', width: 3000, height: 4000 },
  { name: 'small photo', width: 40, height: 30 },
]

for (const viewport of viewports) {
  test.describe(`initial image at ${viewport.width}px`, () => {
    test.use({ viewport })

    for (const photo of photos) {
      test(`${photo.name} fits whole and centered`, async ({ page, prisma, configurationId }) => {
        void configurationId // issues the owner cookie
        const configuration = await createConfiguration(prisma, { width: photo.width, height: photo.height })
        try {
          const { canvas, frame } = await open(page, configuration.id)
          const area = await box(canvas)
          const image = await box(frame)

          expect(image.x).toBeGreaterThanOrEqual(area.x)
          expect(image.y).toBeGreaterThanOrEqual(area.y)
          expect(image.x + image.width).toBeLessThanOrEqual(area.x + area.width)
          expect(image.y + image.height).toBeLessThanOrEqual(area.y + area.height)
          expect(Math.abs(image.x + image.width / 2 - (area.x + area.width / 2))).toBeLessThanOrEqual(1)
          expect(Math.abs(image.y + image.height / 2 - (area.y + area.height / 2))).toBeLessThanOrEqual(1)
          // the resize handles at the corners stay inside the canvas too
          expect(image.x - 10).toBeGreaterThanOrEqual(area.x)
          expect(image.y - 10).toBeGreaterThanOrEqual(area.y)
        } finally {
          await prisma.configuration.delete({ where: { id: configuration.id } })
        }
      })

      test(`${photo.name}: the four resize handles are at least 24 px, centered on their corner and inside the canvas`, async ({ page, prisma, configurationId }) => {
        void configurationId // issues the owner cookie
        const configuration = await createConfiguration(prisma, { width: photo.width, height: photo.height })
        try {
          const { canvas, frame } = await open(page, configuration.id)
          const area = await box(canvas)
          // react-rnd places each handle in a wrapper positioned at the corner; ours must stay centered in it
          const handles = frame.locator('xpath=..').locator('div.rounded-full')
          await expect(handles).toHaveCount(4)
          for (const handle of await handles.all()) {
            const [mine, wrapper] = await Promise.all([box(handle), box(handle.locator('xpath=..'))])
            expect(mine.width).toBeGreaterThanOrEqual(24)
            expect(mine.height).toBeGreaterThanOrEqual(24)
            expect(Math.abs(mine.x + mine.width / 2 - (wrapper.x + wrapper.width / 2))).toBeLessThanOrEqual(1)
            expect(Math.abs(mine.y + mine.height / 2 - (wrapper.y + wrapper.height / 2))).toBeLessThanOrEqual(1)
            expect(mine.x).toBeGreaterThanOrEqual(area.x)
            expect(mine.y).toBeGreaterThanOrEqual(area.y)
            expect(mine.x + mine.width).toBeLessThanOrEqual(area.x + area.width)
            expect(mine.y + mine.height).toBeLessThanOrEqual(area.y + area.height)
          }
        } finally {
          await prisma.configuration.delete({ where: { id: configuration.id } })
        }
      })
    }
  })
}

test.describe('keyboard and buttons', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('arrows, +, - and 0 move, zoom and reset the image', async ({ page, configurationId }) => {
    const { canvas, frame } = await open(page, configurationId)
    const initial = await relativeBox(canvas, frame)

    await frame.focus()
    await page.keyboard.press('ArrowRight')
    let current = await relativeBox(canvas, frame)
    expect(current.x - initial.x).toBeCloseTo(8, 0)
    expect(current.y).toBeCloseTo(initial.y, 0)

    await page.keyboard.press('Shift+ArrowRight')
    current = await relativeBox(canvas, frame)
    expect(current.x - initial.x).toBeCloseTo(8 + 32, 0)

    await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowUp')
    current = await relativeBox(canvas, frame)
    expect(current.x).toBeCloseTo(initial.x, 0)
    expect(current.y - initial.y).toBeCloseTo(-8, 0)

    await page.keyboard.press('0')
    expect((await relativeBox(canvas, frame)).y).toBeCloseTo(initial.y, 0)

    await page.keyboard.type('+')
    const zoomed = await relativeBox(canvas, frame)
    expect(zoomed.width).toBeGreaterThan(initial.width)
    expect((zoomed.width - 6) / (initial.width - 6)).toBeCloseTo(1.05, 1)
    expect(zoomed.width / zoomed.height).toBeCloseTo(initial.width / initial.height, 1)

    await page.keyboard.type('-')
    await page.keyboard.type('-')
    expect((await relativeBox(canvas, frame)).width).toBeLessThan(initial.width)

    await page.keyboard.press('0')
    const reset = await relativeBox(canvas, frame)
    expect(reset.x).toBeCloseTo(initial.x, 0)
    expect(reset.width).toBeCloseTo(initial.width, 0)
  })

  test('the controls are reachable with Tab and named', async ({ page, configurationId }) => {
    const { frame } = await open(page, configurationId)
    const group = page.getByRole('group', { name: design.controls.label, exact: true })
    await expect(group).toBeVisible()

    await frame.focus()
    const labels = [
      design.controls.moveUp,
      design.controls.moveDown,
      design.controls.moveLeft,
      design.controls.moveRight,
      design.controls.zoomIn,
      design.controls.zoomOut,
      design.controls.reset,
    ]
    for (const label of labels) {
      await page.keyboard.press('Tab')
      await expect(group.getByRole('button', { name: label, exact: true })).toBeFocused()
    }
  })

  test('the buttons move, zoom and reset the image', async ({ page, configurationId }) => {
    const { canvas, frame } = await open(page, configurationId)
    const initial = await relativeBox(canvas, frame)
    const button = (name: string) => page.getByRole('button', { name, exact: true })

    await button(design.controls.moveRight).click()
    await button(design.controls.moveDown).click()
    let current = await relativeBox(canvas, frame)
    expect(current.x - initial.x).toBeCloseTo(8, 0)
    expect(current.y - initial.y).toBeCloseTo(8, 0)

    await button(design.controls.zoomIn).click()
    expect((await relativeBox(canvas, frame)).width).toBeGreaterThan(initial.width)
    await button(design.controls.zoomOut).click()
    await button(design.controls.zoomOut).click()
    expect((await relativeBox(canvas, frame)).width).toBeLessThan(initial.width)

    await button(design.controls.reset).click()
    current = await relativeBox(canvas, frame)
    expect(current.x).toBeCloseTo(initial.x, 0)
    expect(current.y).toBeCloseTo(initial.y, 0)
    expect(current.width).toBeCloseTo(initial.width, 0)
  })

  test('the image cannot be moved out of the container with the keyboard', async ({ page, configurationId }) => {
    const { canvas, frame } = await open(page, configurationId)
    await frame.focus()
    for (let i = 0; i < 40; i++) await page.keyboard.press('Shift+ArrowLeft')
    const current = await relativeBox(canvas, frame)
    expect(current.x).toBeGreaterThanOrEqual(0)
    expect(current.x).toBeLessThan(8)
  })
})

test.describe('loading errors', () => {
  test('a display error offers a retry and recovers', async ({ page, configurationId }) => {
    await page.route('**/_next/image**', (route) => route.abort('failed'))
    await page.goto(`/en/configure/design?id=${configurationId}`)

    const alert = page.getByRole('alert').filter({ hasText: design.imageLoadError.title })
    await expect(alert).toBeVisible()
    await expect(alert).toContainText(design.imageLoadError.description)

    await page.unroute('**/_next/image**')
    await alert.getByRole('button', { name: design.imageLoadError.retry }).click()
    await expect(alert).toBeHidden()
    await expect(page.getByAltText(design.uploadedImageAlt, { exact: true })).toHaveJSProperty('complete', true)
    await expect(page.getByAltText(design.uploadedImageAlt, { exact: true })).not.toHaveJSProperty('naturalWidth', 0)
  })

  test('an image that fails while saving shows the error and re-enables the button', async ({ page, prisma, configurationId }) => {
    void configurationId // issues the owner cookie
    const configuration = await createConfiguration(prisma, { width: 500, height: 500 })
    try {
      await open(page, configuration.id)
      await page.route('**/samples/case-2.png', (route) => route.abort('failed'))

      const save = page.getByRole('button', { name: design.continue })
      await save.click()
      await expect(page.getByText(design.imageLoadError.title, { exact: true }).first()).toBeVisible()
      await expect(save).toBeEnabled()
      await expect(page.getByRole('button', { name: design.saving })).toHaveCount(0)
    } finally {
      await prisma.configuration.delete({ where: { id: configuration.id } })
    }
  })
})

type DrawCall = { canvasWidth: number; canvasHeight: number; x: number; y: number; width: number; height: number }

// Records where the export draws the user image: the same numbers the manufacturing file gets.
async function recordExportDraws(page: Page) {
  await page.addInitScript(() => {
    const draws: DrawCall[] = []
    ;(window as unknown as { __draws: DrawCall[] }).__draws = draws
    const original = CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      if (args.length === 5) {
        const [, x, y, width, height] = args as [unknown, number, number, number, number]
        draws.push({ canvasWidth: this.canvas.width, canvasHeight: this.canvas.height, x, y, width, height })
      }
      return (original as (...a: unknown[]) => void).apply(this, args)
    } as typeof original
  })
}

// Saves, then compares what the export drew (scaled back to the screen) with the visible image.
async function expectExportToMatchVisible(page: Page, frame: Locator) {
  const getDraws = () => page.evaluate(() => (window as unknown as { __draws: DrawCall[] }).__draws)
  const before = (await getDraws()).length
  await page.getByRole('button', { name: design.continue }).click()
  await expect.poll(async () => (await getDraws()).length).toBeGreaterThan(before)
  const draw = (await getDraws())[before]
  // the upload cannot succeed here: wait for the failed save to release the button
  await expect(page.getByRole('button', { name: design.continue })).toBeEnabled({ timeout: 30_000 })

  const [phoneCase, image] = await Promise.all([
    box(page.getByAltText(design.phoneTemplateAlt, { exact: true })),
    box(frame),
  ])
  const scaleX = phoneCase.width / draw.canvasWidth
  const scaleY = phoneCase.height / draw.canvasHeight
  expect(Math.abs(draw.x * scaleX - (image.x - phoneCase.x))).toBeLessThanOrEqual(0.5)
  expect(Math.abs(draw.y * scaleY - (image.y - phoneCase.y))).toBeLessThanOrEqual(0.5)
  expect(Math.abs(draw.width * scaleX - image.width)).toBeLessThanOrEqual(0.5)
  expect(Math.abs(draw.height * scaleY - image.height)).toBeLessThanOrEqual(0.5)
}

async function dragFrom(page: Page, from: { x: number; y: number }, delta: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + delta.x / 2, from.y + delta.y / 2, { steps: 5 })
  await page.mouse.move(from.x + delta.x, from.y + delta.y, { steps: 5 })
  await page.mouse.up()
}

test.describe('the export matches what is visible', () => {
  for (const viewport of viewports) {
    test.describe(`at ${viewport.width}px`, () => {
      test.use({ viewport })

      for (const size of [{ width: 500, height: 500 }, { width: 4000, height: 3000 }]) {
        test(`${size.width}x${size.height}: initial, dragged, resized and moved with the keyboard`, async ({ page, prisma, configurationId }) => {
          void configurationId // issues the owner cookie
          await recordExportDraws(page)
          const configuration = await createConfiguration(prisma, size)
          try {
            const { canvas, frame } = await open(page, configuration.id)
            // saving scrolls the page to the button, so bring the canvas back before each pointer gesture
            const showCanvas = () => canvas.evaluate((element) => element.scrollIntoView({ block: 'center' }))
            const center = async () => {
              await showCanvas()
              const image = await box(frame)
              return { x: image.x + image.width / 2, y: image.y + image.height / 2 }
            }

            await expectExportToMatchVisible(page, frame)

            // after dragging
            await dragFrom(page, await center(), { x: -10, y: -9 })
            await expectExportToMatchVisible(page, frame)

            // after resizing from the bottom-right handle
            await showCanvas()
            const image = await box(frame)
            const widthBefore = image.width
            await dragFrom(page, { x: image.x + image.width + 3, y: image.y + image.height + 3 }, { x: -18, y: -18 })
            expect((await box(frame)).width).toBeLessThan(widthBefore)
            await expectExportToMatchVisible(page, frame)

            // after keyboard moves and zoom
            await frame.focus()
            await page.keyboard.press('ArrowRight')
            await page.keyboard.press('Shift+ArrowDown')
            await page.keyboard.type('+')
            await expectExportToMatchVisible(page, frame)
          } finally {
            await prisma.configuration.delete({ where: { id: configuration.id } })
          }
        })
      }
    })
  }
})

test('the export has the real resolution and stays under 4 MB', async ({ page, prisma, configurationId }) => {
  void configurationId // issues the owner cookie
  await page.addInitScript(() => {
    const exportsLog: { width: number; height: number; size: number; type: string }[] = []
    ;(window as unknown as { __exports: typeof exportsLog }).__exports = exportsLog
    const original = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      return original.call(this, (blob) => {
        if (blob) exportsLog.push({ width: this.width, height: this.height, size: blob.size, type: blob.type })
        callback(blob)
      }, type, quality)
    }
  })
  const configuration = await createConfiguration(prisma, { width: 500, height: 500 })
  try {
    await open(page, configuration.id)
    await page.getByRole('button', { name: design.continue }).click()
    await expect.poll(() => page.evaluate(
      () => (window as unknown as { __exports: unknown[] }).__exports.length,
    )).toBeGreaterThan(0)
    const [exported] = await page.evaluate(
      () => (window as unknown as { __exports: { width: number; height: number; size: number; type: string }[] }).__exports,
    )
    expect(exported).toMatchObject({ width: 896, height: 1831 })
    expect(exported.size).toBeLessThanOrEqual(4 * 1024 * 1024)
    expect(['image/png', 'image/webp']).toContain(exported.type)
  } finally {
    await prisma.configuration.delete({ where: { id: configuration.id } })
  }
})

test('returning to the design restores the saved model, color, material and finish', async ({ page, prisma, configurationId }) => {
  void configurationId // issues the owner cookie
  const configuration = await createConfiguration(prisma, { width: 500, height: 500 })
  await prisma.configuration.update({
    where: { id: configuration.id },
    data: { model: 'iphone15', color: 'rose', material: 'polycarbonate', finish: 'textured' },
  })
  try {
    await open(page, configuration.id)
    await expect(page.getByRole('combobox')).toHaveText(/iPhone 15/)
    await expect(page.getByRole('radio', { name: optionLabels.color.rose, exact: true }))
      .toHaveAttribute('aria-checked', 'true')
    await expect(page.getByRole('radio', { name: optionLabels.material.polycarbonate }))
      .toHaveAttribute('aria-checked', 'true')
    await expect(page.getByRole('radio', { name: optionLabels.finish.textured }))
      .toHaveAttribute('aria-checked', 'true')
  } finally {
    await prisma.configuration.delete({ where: { id: configuration.id } })
  }
})

test('a configuration without saved options starts with the defaults', async ({ page, prisma, configurationId }) => {
  void configurationId // issues the owner cookie
  const configuration = await createConfiguration(prisma, { width: 500, height: 500 })
  try {
    await open(page, configuration.id)
    await expect(page.getByRole('combobox')).toHaveText(/iPhone X/)
    await expect(page.getByRole('radio', { name: optionLabels.material.silicone }))
      .toHaveAttribute('aria-checked', 'true')
  } finally {
    await prisma.configuration.delete({ where: { id: configuration.id } })
  }
})
