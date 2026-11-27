import { expect, it } from 'vitest'
import { sameSnapshot, snapshotFromConfiguration } from '@/lib/orders/order-snapshot'

const snapshot = {
  model: 'iphone15', color: 'black', material: 'silicone', finish: 'smooth',
  imageUrl: '/original.png', croppedImageUrl: '/crop.png',
} as const

it('copies only the manufacturing fields', () => {
  const configuration = { id: 'example', ...snapshot }
  expect(snapshotFromConfiguration(configuration)).toEqual(snapshot)
  expect(sameSnapshot(configuration, snapshot)).toBe(true)
})

it.each(Object.keys(snapshot) as (keyof typeof snapshot)[])('requires a matching %s', field => {
  const incomplete = { ...snapshot, [field]: null }
  expect(snapshotFromConfiguration(incomplete)).toBeNull()
  expect(sameSnapshot(incomplete, snapshot)).toBe(false)
})
