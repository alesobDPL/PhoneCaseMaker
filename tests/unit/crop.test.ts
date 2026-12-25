import { describe, expect, it } from 'vitest'
import {
  clampFrame,
  computeCropDraw,
  FRAME_BORDER,
  MAX_EXPORT_BYTES,
  MIN_OUTPUT_WIDTH,
  moveFrame,
  OUTPUT_SIZE,
  fitImageToCanvas,
  shrinkOutputSize,
  zoomFrame,
} from '@/lib/configurations/crop'

describe('export constants', () => {
  it('targets the real phone-template resolution and the 4 MB upload limit', () => {
    expect(OUTPUT_SIZE).toEqual({ width: 896, height: 1831 })
    expect(MAX_EXPORT_BYTES).toBe(4 * 1024 * 1024)
  })
})

describe('computeCropDraw', () => {
  const caseRect = { left: 100, top: 40, width: 240, height: (240 * 1831) / 896 }

  it('maps a frame without borders at 1:1 when the output equals the case size', () => {
    const draw = computeCropDraw({
      frame: { x: 30, y: 50, width: 80, height: 60 },
      frameBorder: 0,
      containerOrigin: { left: 100, top: 40 },
      containerBorder: { left: 0, top: 0 },
      caseRect: { left: 100, top: 40, width: 240, height: 490 },
      output: { width: 240, height: 490 },
    })
    expect(draw).toEqual({ x: 30, y: 50, width: 80, height: 60 })
  })

  it('compensates the 2 px container border and the 3 px frame border (no ~5 px shift)', () => {
    const base = {
      frame: { x: 150, y: 205, width: 106, height: 206 },
      containerOrigin: { left: 50, top: 20 },
      caseRect,
      output: { width: 896, height: 1831 },
    }
    const withBorders = computeCropDraw({ ...base, frameBorder: FRAME_BORDER, containerBorder: { left: 2, top: 2 } })
    const naive = computeCropDraw({ ...base, frameBorder: 0, containerBorder: { left: 0, top: 0 } })
    const scale = 896 / 240

    // viewport left of the displayed image: 50 + 2 + 150 + 3 = 205; relative to the case: 205 - 100 = 105
    expect(withBorders.x).toBeCloseTo(105 * scale, 6)
    // viewport top: 20 + 2 + 205 + 3 = 230; relative to the case: 230 - 40 = 190
    expect(withBorders.y).toBeCloseTo(190 * (1831 / caseRect.height), 6)
    // the image is the frame minus both borders
    expect(withBorders.width).toBeCloseTo(100 * scale, 6)
    expect(withBorders.height).toBeCloseTo(200 * (1831 / caseRect.height), 6)
    // the old computation was shifted by exactly 5 css px
    expect(withBorders.x - naive.x).toBeCloseTo(5 * scale, 6)
    expect(withBorders.y - naive.y).toBeCloseTo(5 * (1831 / caseRect.height), 6)
  })

  it('scales to a smaller output and keeps proportions', () => {
    const draw = computeCropDraw({
      frame: { x: 0, y: 0, width: 246, height: 246 },
      frameBorder: FRAME_BORDER,
      containerOrigin: { left: 0, top: 0 },
      containerBorder: { left: 0, top: 0 },
      caseRect: { left: 0, top: 0, width: 240, height: 480 },
      output: { width: 480, height: 960 },
    })
    expect(draw).toEqual({ x: 6, y: 6, width: 480, height: 480 })
  })
})

describe('fitImageToCanvas', () => {
  const canvases = [
    { width: 371, height: 596 },
    { width: 892, height: 596 },
  ]
  const images = [
    { width: 50, height: 50 },
    { width: 4000, height: 3000 },
    { width: 3000, height: 4000 },
    { width: 4000, height: 400 },
    { width: 500, height: 500 },
  ]

  for (const canvas of canvases) {
    for (const image of images) {
      it(`fits ${image.width}x${image.height} entirely and centered in ${canvas.width}x${canvas.height}`, () => {
        const frame = fitImageToCanvas(image, canvas)
        // whole frame, handles included (10 px outside the frame), inside the canvas
        expect(frame.x - 10).toBeGreaterThanOrEqual(0)
        expect(frame.y - 10).toBeGreaterThanOrEqual(0)
        expect(frame.x + frame.width + 10).toBeLessThanOrEqual(canvas.width)
        expect(frame.y + frame.height + 10).toBeLessThanOrEqual(canvas.height)
        // centered within rounding
        expect(Math.abs(frame.x + frame.width / 2 - canvas.width / 2)).toBeLessThanOrEqual(1)
        expect(Math.abs(frame.y + frame.height / 2 - canvas.height / 2)).toBeLessThanOrEqual(1)
        // aspect ratio of the displayed image is kept (within rounding)
        const ratio = (frame.width - 2 * FRAME_BORDER) / (frame.height - 2 * FRAME_BORDER)
        expect(ratio / (image.width / image.height)).toBeGreaterThan(0.97)
        expect(ratio / (image.width / image.height)).toBeLessThan(1.03)
      })
    }
  }

  it('fills the limiting axis for a large photo', () => {
    const frame = fitImageToCanvas({ width: 4000, height: 3000 }, { width: 892, height: 596 }, { margin: 16 })
    expect(frame.height).toBe(596 - 32)
  })

  it('never returns a degenerate frame in a tiny canvas', () => {
    const frame = fitImageToCanvas({ width: 4000, height: 3000 }, { width: 10, height: 10 })
    expect(frame.width).toBeGreaterThan(2 * FRAME_BORDER)
    expect(frame.height).toBeGreaterThan(2 * FRAME_BORDER)
  })
})

describe('keyboard geometry', () => {
  const canvas = { width: 400, height: 600 }
  const frame = { x: 100, y: 200, width: 106, height: 206 }

  it('moves by the given delta', () => {
    expect(moveFrame(frame, 8, -8, canvas)).toEqual({ ...frame, x: 108, y: 192 })
    expect(moveFrame(frame, -32, 32, canvas)).toEqual({ ...frame, x: 68, y: 232 })
  })

  it('does not leave the container when moving', () => {
    expect(moveFrame({ ...frame, x: 2 }, -8, 0, canvas).x).toBe(0)
    expect(moveFrame({ ...frame, y: 390 }, 0, 32, canvas).y).toBe(600 - 206)
    expect(moveFrame({ ...frame, x: 290 }, 32, 0, canvas).x).toBe(400 - 106)
  })

  it('keeps a frame larger than the container covering it', () => {
    const big = { x: -50, y: 0, width: 600, height: 800 }
    expect(clampFrame({ ...big, x: 10 }, canvas).x).toBe(0)
    expect(clampFrame({ ...big, x: -500 }, canvas).x).toBe(400 - 600)
  })

  it('zooms in and out by 5 % around the center keeping the aspect ratio', () => {
    const inner = { width: frame.width - 2 * FRAME_BORDER, height: frame.height - 2 * FRAME_BORDER }
    const zoomed = zoomFrame(frame, 1.05, canvas)
    expect(zoomed.width - 2 * FRAME_BORDER).toBeCloseTo(inner.width * 1.05, 6)
    expect(zoomed.height - 2 * FRAME_BORDER).toBeCloseTo(inner.height * 1.05, 6)
    expect(zoomed.x + zoomed.width / 2).toBeCloseTo(frame.x + frame.width / 2, 6)
    expect(zoomed.y + zoomed.height / 2).toBeCloseTo(frame.y + frame.height / 2, 6)

    const out = zoomFrame(frame, 1 / 1.05, canvas)
    expect(out.width).toBeLessThan(frame.width)
    expect(out.height).toBeLessThan(frame.height)
  })

  it('has a minimum and a maximum size', () => {
    let small = frame
    for (let i = 0; i < 200; i++) small = zoomFrame(small, 1 / 1.05, canvas)
    expect(small.width).toBeGreaterThan(2 * FRAME_BORDER)
    expect(small.width - 2 * FRAME_BORDER).toBeGreaterThanOrEqual(24)
    let large = frame
    for (let i = 0; i < 200; i++) large = zoomFrame(large, 1.05, canvas)
    expect(Math.max(large.width, large.height)).toBeLessThanOrEqual(4 * 600 + 2 * FRAME_BORDER)
  })
})

describe('shrinkOutputSize', () => {
  it('reduces the output keeping the aspect ratio, with integer sizes', () => {
    const next = shrinkOutputSize(OUTPUT_SIZE)
    expect(next).not.toBeNull()
    expect(next!.width).toBeLessThan(896)
    expect(Number.isInteger(next!.width) && Number.isInteger(next!.height)).toBe(true)
    expect(next!.height / next!.width).toBeCloseTo(1831 / 896, 2)
  })

  it('stops once the output would be too small', () => {
    let size: typeof OUTPUT_SIZE | null = OUTPUT_SIZE
    let steps = 0
    while (size && steps < 100) {
      expect(size.width).toBeGreaterThanOrEqual(MIN_OUTPUT_WIDTH)
      size = shrinkOutputSize(size)
      steps++
    }
    expect(size).toBeNull()
    expect(steps).toBeLessThan(100)
  })
})
