import type { APIResponse, Page, Route } from '@playwright/test'
import en from '../messages/en/thank-you.json'
import es from '../messages/es/thank-you.json'
import { expect, languages, orderSummaryPath, test } from './fixtures'

const messagesByLocale = { es, en }
const POLL_MS = 2_000
const WINDOW = '02:00'

function isAction(route: Route) {
  return route.request().method() === 'POST' && 'next-action' in route.request().headers()
}

function countActions(page: Page) {
  const counter = { count: 0 }
  page.on('request', request => {
    if (request.method() === 'POST' && 'next-action' in request.headers()) counter.count += 1
  })
  return counter
}

for (const { locale, browserLocale, common } of languages) {
  const messages = messagesByLocale[locale]

  test.describe(`${locale} thank-you signed out`, () => {
    test.use({ locale: browserLocale })

    test('invites a signed-out visitor to sign in without revealing the order', async ({
      page, createUser, createOrder,
    }) => {
      const order = await createOrder(await createUser(), 'usd', { isPaid: true })
      const screens = []

      for (const orderId of [order.id, 'invented-order-id']) {
        const response = await page.goto(orderSummaryPath(locale, orderId))
        expect(response?.status()).toBe(200)

        const signedOut = page.getByTestId('thank-you-signed-out')
        const signIn = signedOut.getByRole('link', { name: messages.signedOut.signIn })
        await expect(signedOut.getByRole('heading', { level: 1, name: messages.signedOut.title })).toBeVisible()
        await expect(signedOut.getByText(messages.signedOut.description)).toBeVisible()
        await expect(page.getByText(orderId)).toHaveCount(0)
        await expect(page.getByRole('status')).toHaveCount(0)
        await expect(signIn).toHaveAttribute('href', /^\/api\/auth\/login\?/)

        const loginUrl = new URL((await signIn.getAttribute('href'))!, page.url())
        expect(loginUrl.searchParams.get('post_login_redirect_url')).toBe(page.url())
        screens.push((await signedOut.innerText()).trim())
      }

      expect(screens[0]).toBe(screens[1])
    })

    test('keeps a missing orderId and a foreign order showing the not found screen', async ({ page, createUser, createOrder, signedInAs }) => {
      const owner = await createUser()
      const order = await createOrder(owner, 'usd', { isPaid: true })

      // The loading state starts the response before the page decides, so the status is 200.
      async function expectNotFound(path: string) {
        expect((await page.goto(path))?.status()).toBe(200)
        await expect(page.getByRole('heading', { level: 1, name: common.notFound.title })).toBeVisible()
        await expect(page.getByTestId('thank-you-signed-out')).toHaveCount(0)
        await expect(page.getByTestId('page-loading')).toHaveCount(0)
      }

      await expectNotFound(`/${locale}/thank-you`)
      await expectNotFound(`/${locale}/thank-you?orderId=`)

      await signedInAs(await createUser())
      await expectNotFound(`/${locale}/thank-you`)
      await expectNotFound(orderSummaryPath(locale, order.id))
      await expect(page.getByText(order.id)).toHaveCount(0)
      await expectNotFound(orderSummaryPath(locale, 'invented-order-id'))
    })
  })
}

test.describe('es thank-you payment check', () => {
  test.use({ locale: 'es-CL' })

  test('hides an isolated failure and confirms the payment afterwards', async ({
    page, prisma, createUser, createOrder, signedInAs,
  }) => {
    const user = await createUser()
    const order = await createOrder(user, 'usd')
    await signedInAs(user)

    const requests = countActions(page)
    let failNext = true
    await page.route(() => true, route => {
      if (isAction(route) && failNext) {
        failNext = false
        return route.abort('failed')
      }
      return route.fallback()
    })
    await page.goto(orderSummaryPath('es', order.id))

    await expect.poll(() => requests.count, { timeout: 10_000 }).toBeGreaterThanOrEqual(2)
    const status = page.getByRole('status')
    await expect(status).toHaveText(es.payment.pending)
    await expect(page.getByRole('button', { name: es.payment.retry })).toHaveCount(0)
    await expect(page.getByRole('link', { name: es.viewOrders })).toHaveCount(0)

    await prisma.order.update({ where: { id: order.id }, data: { isPaid: true } })
    await expect(status).toHaveText(es.payment.confirmed, { timeout: 15_000 })
  })

  test('keeps checking when the refresh after a paid status still brings the order unpaid', async ({
    page, prisma, createUser, createOrder, signedInAs,
  }) => {
    const user = await createUser()
    const order = await createOrder(user, 'usd')
    await signedInAs(user)

    const url = orderSummaryPath('es', order.id)
    const pathname = new URL(url, 'http://localhost').pathname
    let unpaid: { response: APIResponse, body: Buffer } | null = null
    let staleRefreshes = 2
    await page.route(target => target.pathname === pathname, async route => {
      const request = route.request()
      if (request.method() !== 'GET' || request.headers().rsc !== '1') return route.fallback()
      // The first refresh is let through to keep a copy of the page as it is while unpaid;
      // once the payment is recorded, that copy is served again in place of the real page.
      if (!unpaid) {
        const response = await route.fetch()
        unpaid = { response, body: await response.body() }
        return route.fulfill({ response })
      }
      if (staleRefreshes === 0) return route.fallback()
      staleRefreshes -= 1
      return route.fulfill({ response: unpaid.response, body: unpaid.body })
    })
    await page.goto(url)
    const status = page.getByRole('status')
    await expect(status).toHaveText(es.payment.pending)
    await page.evaluate(() => (window as unknown as { next: { router: { refresh(): void } } }).next.router.refresh())
    await expect.poll(() => unpaid !== null).toBe(true)

    await prisma.order.update({ where: { id: order.id }, data: { isPaid: true } })
    await expect(status).toHaveText(es.payment.confirmed, { timeout: 20_000 })
    expect(staleRefreshes).toBe(0)
  })

  test('shows the error with its two exits after three failures in a row, then retries', async ({
    page, prisma, createUser, createOrder, signedInAs,
  }) => {
    test.setTimeout(60_000)
    const user = await createUser()
    const order = await createOrder(user, 'usd')
    await signedInAs(user)

    const requests = countActions(page)
    let failing = true
    await page.route(() => true, route => (isAction(route) && failing
      ? route.fulfill({ status: 500, body: 'boom' })
      : route.fallback()))
    await page.goto(orderSummaryPath('es', order.id))

    const status = page.getByRole('status')
    await expect(status).toHaveText(es.payment.error, { timeout: 20_000 })
    await expect(page.getByRole('status')).toHaveCount(1)
    await expect(status.getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('button', { name: es.payment.retry })).toBeVisible()
    await expect(page.getByRole('link', { name: es.viewOrders })).toHaveAttribute('href', '/es/orders')

    const stopped = requests.count
    expect(stopped).toBeGreaterThanOrEqual(3)
    await page.waitForTimeout(POLL_MS * 2 + 500)
    expect(requests.count).toBe(stopped)

    failing = false
    await prisma.order.update({ where: { id: order.id }, data: { isPaid: true } })
    await page.getByRole('button', { name: es.payment.retry }).click()
    await expect(status).toHaveText(es.payment.confirmed, { timeout: 15_000 })
  })

  test('stops after two minutes, ignores window focus and resumes on request', async ({
    page, createUser, createOrder, signedInAs,
  }) => {
    const user = await createUser()
    const order = await createOrder(user, 'usd')
    await signedInAs(user)

    await page.clock.install()
    const requests = countActions(page)
    await page.goto(orderSummaryPath('es', order.id))
    const status = page.getByRole('status')
    await expect(status).toHaveText(es.payment.pending)
    await expect(page.getByRole('button', { name: es.payment.retry })).toHaveCount(0)

    await page.clock.runFor(WINDOW)
    await expect(status).toHaveText(es.payment.delayed)
    await expect(page.getByRole('button', { name: es.payment.retry })).toBeVisible()
    await expect(page.getByRole('link', { name: es.viewOrders })).toHaveAttribute('href', '/es/orders')
    await page.waitForTimeout(500)

    const stopped = requests.count
    expect(stopped).toBeGreaterThan(0)
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.clock.runFor(POLL_MS * 5)
    await page.waitForTimeout(500)
    expect(requests.count).toBe(stopped)

    await page.getByRole('button', { name: es.payment.retry }).click()
    await expect(status).toHaveText(es.payment.pending)
    await expect(page.getByRole('button', { name: es.payment.retry })).toHaveCount(0)
    await page.clock.runFor(POLL_MS)
    await expect.poll(() => requests.count).toBeGreaterThan(stopped)

    await page.clock.runFor(WINDOW)
    await expect(status).toHaveText(es.payment.delayed)
  })

  test('writes a shipping address without stray commas or empty lines', async ({
    page, prisma, createUser, createOrder, signedInAs,
  }) => {
    const user = await createUser()
    await signedInAs(user)
    const cases = [
      { address: { city: 'Berlín', postalCode: '10115', state: null }, line: 'Berlín 10115' },
      { address: { city: 'Santiago', postalCode: '8320000', state: 'RM' }, line: 'Santiago, RM 8320000' },
      { address: { city: '', postalCode: '', state: null }, line: null },
    ]
    const addressIds: string[] = []

    try {
      for (const { address, line } of cases) {
        const order = await createOrder(user, 'usd', { isPaid: true })
        const created = await prisma.shippingAddress.create({
          data: { name: 'Ana Pérez', street: 'Calle Mayor 1', country: 'DE', ...address },
        })
        addressIds.push(created.id)
        await prisma.order.update({ where: { id: order.id }, data: { shippingAddressId: created.id } })

        await page.goto(orderSummaryPath('es', order.id))
        const text = await page.getByRole('region', { name: es.shippingAddress }).locator('address').innerText()
        const lines = text.split('\n')
        expect(lines).toEqual(['Ana Pérez', 'Calle Mayor 1', ...(line ? [line] : []), 'DE'])
        expect(text).not.toMatch(/,\s*(,|$)|^\s*,|\s{2,}/m)
      }
    } finally {
      await prisma.order.updateMany({ where: { shippingAddressId: { in: addressIds } }, data: { shippingAddressId: null } })
      await prisma.shippingAddress.deleteMany({ where: { id: { in: addressIds } } })
    }
  })
})
