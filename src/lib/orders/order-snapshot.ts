import type { Order } from '@prisma/client'

type SnapshotFields = Pick<Order, 'model' | 'color' | 'material' | 'finish' | 'imageUrl' | 'croppedImageUrl'>
export type OrderSnapshot = { [K in keyof SnapshotFields]: NonNullable<SnapshotFields[K]> }

export function snapshotFromConfiguration(config: SnapshotFields): OrderSnapshot | null {
  const { model, color, material, finish, imageUrl, croppedImageUrl } = config
  if (!model || !color || !material || !finish || !imageUrl || !croppedImageUrl) return null
  return { model, color, material, finish, imageUrl, croppedImageUrl }
}

export function sameSnapshot(order: SnapshotFields, snapshot: OrderSnapshot): boolean {
  return order.model === snapshot.model && order.color === snapshot.color
    && order.material === snapshot.material && order.finish === snapshot.finish
    && order.imageUrl === snapshot.imageUrl && order.croppedImageUrl === snapshot.croppedImageUrl
}
