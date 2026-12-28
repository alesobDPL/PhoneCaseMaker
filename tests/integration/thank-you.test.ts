import { mockKindeUser } from '../helpers/auth'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db'
import { createConfiguration, createOrder, createUser, resetDb } from '../helpers/db'
import { getPaymentStatus } from '@/app/[locale]/thank-you/actions'
import ThankYouPage from '@/app/[locale]/thank-you/page'
import esMessages from '../../messages/es/thank-you.json'
import { getOrderSummary } from '@/lib/orders/get-order-summary'
import { parseOrderIdParam } from '@/lib/orders/parse-order-id-param'

vi.mock('next-intl/server', () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async () => (key: string) =>
    key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], esMessages) ?? key,
}))

vi.mock('@/app/[locale]/thank-you/ThankYou', () => ({ default: vi.fn() }))

const NOT_FOUND = /NEXT_NOT_FOUND|NEXT_HTTP_ERROR_FALLBACK;404/

describe('thank-you orderId parameters', () => {
  it('accepts a single non-empty orderId', () => {
    expect(parseOrderIdParam('order-123')).toBe('order-123')
  })

  it('missing or repeated orderId parameters are not found', () => {
    expect(parseOrderIdParam(undefined)).toBeNull()
    expect(parseOrderIdParam('')).toBeNull()
    expect(parseOrderIdParam(['one', 'two'])).toBeNull()
    expect(parseOrderIdParam(['one'])).toBeNull()
    expect(parseOrderIdParam([])).toBeNull()
  })
})

describe('thank-you order access', () => {
  beforeEach(async () => {
    await resetDb()
    mockKindeUser(null)
  })

  it('owner gets isPaid false then true', async () => {
    const user = await createUser()
    const order = await createOrder({ userId: user.id })
    mockKindeUser(user)

    expect(await getPaymentStatus({ orderId: order.id })).toEqual({ isPaid: false })
    expect(await getOrderSummary(order.id, user.id)).toMatchObject({
      id: order.id, isPaid: false, amountCents: 1400,
      configuration: { model: 'iphone15', material: 'silicone', finish: 'smooth', croppedImageUrl: 'https://example.com/case-cropped.jpg' },
      shippingAddress: null,
    })

    await db.order.update({ where: { id: order.id }, data: { isPaid: true } })
    expect(await getPaymentStatus({ orderId: order.id })).toEqual({ isPaid: true })
    expect((await getOrderSummary(order.id, user.id)).isPaid).toBe(true)
  })

  it('returns the CLP amount in minor units for a textured polycarbonate case', async () => {
    const configuration = await createConfiguration({ material: 'polycarbonate', finish: 'textured' })
    const order = await createOrder({ configurationId: configuration.id, currency: 'clp' })

    expect(await getOrderSummary(order.id, order.userId)).toMatchObject({
      currency: 'clp',
      amountCents: 21_970,
    })
  })

  it("other user's order is not found", async () => {
    const order = await createOrder()
    const other = await createUser()
    mockKindeUser(other)

    await expect(getPaymentStatus({ orderId: order.id })).rejects.toThrow(NOT_FOUND)
    await expect(getOrderSummary(order.id, other.id)).rejects.toThrow(NOT_FOUND)
  })

  it('anonymous is not found', async () => {
    const order = await createOrder()
    await expect(getPaymentStatus({ orderId: order.id })).rejects.toThrow(NOT_FOUND)
  })

  it('missing orders are not found', async () => {
    const user = await createUser()
    mockKindeUser(user)
    await expect(getPaymentStatus({ orderId: 'missing-order' })).rejects.toThrow(NOT_FOUND)
    await expect(getOrderSummary('missing-order', user.id)).rejects.toThrow(NOT_FOUND)
  })
})

describe('thank-you action input', () => {
  beforeEach(async () => {
    await resetDb()
    mockKindeUser(null)
  })
  afterEach(() => vi.restoreAllMocks())

  it.each([undefined, null, '', 123, { id: 'x' }, ['order-1'], true])(
    'does not query the database for orderId %j', async (orderId) => {
      const user = await createUser()
      mockKindeUser(user)
      const findFirst = vi.spyOn(db.order, 'findFirst')

      await expect(getPaymentStatus({ orderId } as never)).rejects.toThrow(NOT_FOUND)
      expect(findFirst).not.toHaveBeenCalled()
    },
  )
})

describe('thank-you page access', () => {
  const render = (orderId: string | string[] | undefined, locale = 'es') =>
    ThankYouPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({ orderId }) })

  beforeEach(async () => {
    await resetDb()
    mockKindeUser(null)
  })
  afterEach(() => vi.restoreAllMocks())

  it('signed-out visitors get the same sign-in screen for an existing and an invented order', async () => {
    const order = await createOrder()
    const findFirst = vi.spyOn(db.order, 'findFirst')
    const findUnique = vi.spyOn(db.order, 'findUnique')
    const markup = async (id: string) => renderToStaticMarkup(await render(id) as never)
    const existing = await markup(order.id)
    const invented = await markup('invented-order-id')

    expect(findFirst).not.toHaveBeenCalled()
    expect(findUnique).not.toHaveBeenCalled()
    const visible = (html: string, id: string) =>
      html.replaceAll(encodeURIComponent(id), 'ORDER').replaceAll(id, 'ORDER')
    expect(visible(existing, order.id)).toBe(visible(invented, 'invented-order-id'))
    expect(existing).toContain('data-testid="thank-you-signed-out"')
    expect(existing).toContain(esMessages.signedOut.title)
    expect(existing).toContain(esMessages.signedOut.description)
    expect(existing).toContain(esMessages.signedOut.signIn)
    expect(existing).toContain('<h1')
    const text = existing.replace(/<[^>]*>/g, ' ')
    expect(text).not.toContain(order.id)
  })

  it.each([undefined, '', ['one', 'two']])('is not found without a usable orderId (%j)', async (orderId) => {
    await expect(render(orderId)).rejects.toThrow(NOT_FOUND)
    mockKindeUser(await createUser())
    await expect(render(orderId)).rejects.toThrow(NOT_FOUND)
  })

  it('is not found for a signed-in visitor with another buyer’s or a missing order', async () => {
    const order = await createOrder()
    mockKindeUser(await createUser())
    await expect(render(order.id)).rejects.toThrow(NOT_FOUND)
    await expect(render('missing-order')).rejects.toThrow(NOT_FOUND)
  })
})
