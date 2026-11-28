import { describe, expect, it } from 'vitest'
import { readImageDimensions } from '@/lib/image-dimensions'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptV', 'base64')

function jpeg(marker: number) {
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xe1, 0, 4, 0xff, 0xc0, // Marker-like bytes within APP1
    0xff, 0xff, marker, 0, 11, 8, 0, 37, 1, 3, 1, 1, 0x11, 0,
    0xff, 0xd9,
  ])
}

function webp(chunk: string, payload: number[]) {
  const data = Buffer.alloc(20 + payload.length + payload.length % 2)
  data.write('RIFF')
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WEBP' + chunk, 8)
  data.writeUInt32LE(payload.length, 16)
  data.set(payload, 20)
  return data
}

const vp8 = webp('VP8 ', [0x10, 0, 0, 0x9d, 1, 0x2a, 3, 0x41, 37, 0x80])
const vp8l = webp('VP8L', [0x2f, 2, 1, 9, 0])
const vp8x = webp('VP8X', [0, 0, 0, 0, 2, 1, 0, 36, 0, 0])

describe('readImageDimensions', () => {
  it('reads a PNG IHDR from a Uint8Array view', () => {
    const data = Uint8Array.from([42, ...png, 42])
    expect(readImageDimensions(data.subarray(1, -1))).toEqual({ type: 'png', width: 1, height: 1 })
  })

  it.each([0xc0, 0xc2])('reads JPEG dimensions from SOF %i', marker => {
    expect(readImageDimensions(jpeg(marker))).toEqual({ type: 'jpeg', width: 259, height: 37 })
  })

  it.each([['VP8', vp8], ['VP8L', vp8l], ['VP8X', vp8x]] as const)('reads %s', (_, data) => {
    expect(readImageDimensions(data)).toEqual({ type: 'webp', width: 259, height: 37 })
  })

  it.each([
    ['SVG', Buffer.from('<svg width="1" height="1"/>')],
    ['GIF', Buffer.from('GIF89a')],
    ['empty data', Buffer.alloc(0)],
    ['truncated IHDR', png.subarray(0, 23)],
    ['truncated JPEG segment', jpeg(0xc0).subarray(0, -3)],
    ['invalid JPEG segment length', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1])],
    ['DHT', jpeg(0xc4)], ['JPG', jpeg(0xc8)], ['DAC', jpeg(0xcc)],
    ['truncated VP8', vp8.subarray(0, 29)],
    ['truncated VP8L', vp8l.subarray(0, 24)],
    ['truncated VP8X', vp8x.subarray(0, 29)],
    ['unknown WebP chunk', webp('JUNK', Array(10).fill(0))],
    ['short WebP chunk', webp('VP8X', [0, 0])],
  ] as const)('rejects %s', (_, data) => {
    expect(readImageDimensions(data)).toBeNull()
  })
})
