import { expect, it } from 'vitest'
import { snapshotFromConfiguration } from '@/lib/orders/order-snapshot'

const snapshot = {
  model: 'iphone15', color: 'black', material: 'silicone', finish: 'smooth',
  imageUrl: '/original.png', croppedImageUrl: '/crop.png',
} as const

it('copies only the manufacturing fields', () => {
  const configuration = { id: 'example', ...snapshot }
  expect(snapshotFromConfiguration(configuration)).toEqual(snapshot)
})

it.each(Object.keys(snapshot) as (keyof typeof snapshot)[])('requires %s', field => {
  const incomplete = { ...snapshot, [field]: null }
  expect(snapshotFromConfiguration(incomplete)).toBeNull()
})
