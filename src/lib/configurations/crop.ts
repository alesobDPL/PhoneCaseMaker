// Pure geometry for the design configurator: no DOM, so it can be unit tested.

export type Size = { width: number; height: number }
export type Frame = { x: number; y: number; width: number; height: number }

/** Resolution of the manufacturing file, equal to the phone template (896 x 1831). */
export const OUTPUT_SIZE: Size = { width: 896, height: 1831 }
/** Upload limit of the image router. */
export const MAX_EXPORT_BYTES = 4 * 1024 * 1024
export const MIN_OUTPUT_WIDTH = 448
/** Border (px) of the draggable frame; the image is drawn inside it. */
export const FRAME_BORDER = 3

/** Space kept around the frame at fit time so the resize handles (10 px outside) stay visible. */
export const FIT_MARGIN = 16
export const MIN_IMAGE_SIDE = 24
export const MAX_CANVAS_MULTIPLE = 4
export const MOVE_STEP = 8
export const MOVE_STEP_LARGE = 32
export const ZOOM_FACTOR = 1.05

type FitOptions = { margin?: number; frameBorder?: number }

/** Largest centered frame (borders included) that fits the whole image inside the canvas. */
export function fitImageToCanvas(
  image: Size,
  canvas: Size,
  { margin = FIT_MARGIN, frameBorder = FRAME_BORDER }: FitOptions = {},
): Frame {
  const availableWidth = Math.max(1, canvas.width - 2 * margin - 2 * frameBorder)
  const availableHeight = Math.max(1, canvas.height - 2 * margin - 2 * frameBorder)
  const scale = Math.min(availableWidth / image.width, availableHeight / image.height)
  const width = Math.max(1, Math.round(image.width * scale)) + 2 * frameBorder
  const height = Math.max(1, Math.round(image.height * scale)) + 2 * frameBorder
  return {
    x: Math.round((canvas.width - width) / 2),
    y: Math.round((canvas.height - height) / 2),
    width,
    height,
  }
}

function clampAxis(position: number, size: number, bound: number) {
  // A frame larger than the canvas may slide, but never leaves a gap.
  const min = Math.min(0, bound - size)
  const max = Math.max(0, bound - size)
  return Math.min(max, Math.max(min, position))
}

export function clampFrame(frame: Frame, canvas: Size): Frame {
  return {
    ...frame,
    x: clampAxis(frame.x, frame.width, canvas.width),
    y: clampAxis(frame.y, frame.height, canvas.height),
  }
}

export function moveFrame(frame: Frame, dx: number, dy: number, canvas: Size): Frame {
  return clampFrame({ ...frame, x: frame.x + dx, y: frame.y + dy }, canvas)
}

/** Scales the displayed image by `factor` around the frame center, keeping its aspect ratio. */
export function zoomFrame(
  frame: Frame,
  factor: number,
  canvas: Size,
  frameBorder: number = FRAME_BORDER,
): Frame {
  const innerWidth = frame.width - 2 * frameBorder
  const innerHeight = frame.height - 2 * frameBorder
  const limitedFactor = Math.min(
    Math.max(factor, MIN_IMAGE_SIDE / Math.min(innerWidth, innerHeight)),
    (MAX_CANVAS_MULTIPLE * Math.max(canvas.width, canvas.height)) / Math.max(innerWidth, innerHeight),
  )
  const width = innerWidth * limitedFactor + 2 * frameBorder
  const height = innerHeight * limitedFactor + 2 * frameBorder
  return clampFrame({
    x: frame.x + (frame.width - width) / 2,
    y: frame.y + (frame.height - height) / 2,
    width,
    height,
  }, canvas)
}

type CropDrawInput = {
  /** Frame in container padding-box coordinates (what react-rnd reports). */
  frame: Frame
  frameBorder: number
  /** Viewport position of the container border box. */
  containerOrigin: { left: number; top: number }
  /** Container border widths (clientLeft / clientTop): absolute children start inside them. */
  containerBorder: { left: number; top: number }
  /** Viewport rect of the phone template. */
  caseRect: { left: number; top: number; width: number; height: number }
  output: Size
}

/** Where to draw the user image on the output canvas (output pixels). */
export function computeCropDraw({
  frame, frameBorder, containerOrigin, containerBorder, caseRect, output,
}: CropDrawInput): Frame {
  const scaleX = output.width / caseRect.width
  const scaleY = output.height / caseRect.height
  const left = containerOrigin.left + containerBorder.left + frame.x + frameBorder - caseRect.left
  const top = containerOrigin.top + containerBorder.top + frame.y + frameBorder - caseRect.top
  return {
    x: left * scaleX,
    y: top * scaleY,
    width: (frame.width - 2 * frameBorder) * scaleX,
    height: (frame.height - 2 * frameBorder) * scaleY,
  }
}

/** Next smaller output (keeping the aspect ratio), or null when it would be too small. */
export function shrinkOutputSize(size: Size, factor = 0.85): Size | null {
  const width = Math.round(size.width * factor)
  if (width < MIN_OUTPUT_WIDTH) return null
  return { width, height: Math.round((width * OUTPUT_SIZE.height) / OUTPUT_SIZE.width) }
}
