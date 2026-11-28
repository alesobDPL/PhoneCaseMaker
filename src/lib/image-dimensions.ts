type ImageDimensions = { width: number; height: number; type: 'png' | 'jpeg' | 'webp' }

function readJpeg(view: DataView): ImageDimensions | null {
  let offset = 2 // Skip SOI.
  while (offset < view.byteLength) {
    if (view.getUint8(offset) !== 0xff) return null
    while (offset < view.byteLength && view.getUint8(offset) === 0xff) offset++
    if (offset === view.byteLength) return null
    const marker = view.getUint8(offset++)
    if (marker === 0 || marker === 0xd8 || marker === 0xd9 || marker === 0xda) return null
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue

    if (offset + 2 > view.byteLength) return null
    const length = view.getUint16(offset)
    if (length < 2 || offset + length > view.byteLength) return null
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 11 || length !== 8 + 3 * view.getUint8(offset + 7)) return null
      return { type: 'jpeg', width: view.getUint16(offset + 5), height: view.getUint16(offset + 3) }
    }
    offset += length
  }
  return null
}

function readWebp(view: DataView): ImageDimensions | null {
  if (view.byteLength < 20 || view.getUint32(8) !== 0x57454250 /* WEBP */) return null
  const riffEnd = 8 + view.getUint32(4, true)
  const size = view.getUint32(16, true)
  if (riffEnd > view.byteLength || 20 + size + size % 2 > riffEnd) return null

  switch (view.getUint32(12)) {
    case 0x56503820: { // VP8 key frame
      if (size < 10 || (view.getUint8(20) & 1) !== 0) return null
      if (view.getUint16(23) !== 0x9d01 || view.getUint8(25) !== 0x2a) return null
      return { type: 'webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
    }
    case 0x5650384c: { // VP8L
      if (size < 5 || view.getUint8(20) !== 0x2f) return null
      const bits = view.getUint32(21, true)
      if ((bits >>> 29) !== 0) return null
      return { type: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    }
    case 0x56503858: { // VP8X stores canvas size minus one in two little-endian 24-bit integers.
      if (size !== 10) return null
      const width = 1 + view.getUint16(24, true) + (view.getUint8(26) << 16)
      const height = 1 + view.getUint16(27, true) + (view.getUint8(29) << 16)
      return { type: 'webp', width, height }
    }
    default:
      return null
  }
}

export function readImageDimensions(bytes: Uint8Array): ImageDimensions | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.byteLength < 4) return null
  if (view.getUint16(0) === 0xffd8) return readJpeg(view)
  if (view.getUint32(0) === 0x52494646 /* RIFF */) return readWebp(view)
  if (view.byteLength >= 33 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a
    && view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452 /* IHDR */) {
    return { type: 'png', width: view.getUint32(16), height: view.getUint32(20) }
  }
  return null
}
