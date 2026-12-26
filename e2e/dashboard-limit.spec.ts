import en from '../messages/en/dashboard.json'
import es from '../messages/es/dashboard.json'
import { expect, languages, test } from './fixtures'

const messagesByLocale = { es, en }
const LIMIT = 50

for (const { locale, browserLocale } of languages) {
  const messages = messagesByLocale[locale]

  test.describe(`${locale} dashboard table limit`, () => {
    test.use({ locale: browserLocale })

    test('says the table is limited when there are more paid orders than rows', async ({
      page, prisma, createUser, createOrder, signedInAs,
    }) => {
      const buyer = await createUser()
      for (let index = 0; index <= LIMIT; index += 1) await createOrder(buyer, 'usd', { isPaid: true })
      const samples = await prisma.order.count({ where: { isPaid: true, isSample: true } })
      await signedInAs(buyer)

      await page.goto(`/${locale}/dashboard`)

      await expect(page.locator('tbody tr')).toHaveCount(LIMIT)
      const notice = messages.orders.limited
        .replace('{shown}', String(LIMIT))
        .replace('{total}', String(LIMIT + 1 + samples))
      await expect(page.getByText(notice, { exact: true })).toBeVisible()
    })

    test('shows no notice while every paid order fits in the table', async ({
      page, createUser, createOrder, signedInAs,
    }) => {
      const buyer = await createUser()
      await createOrder(buyer, 'usd', { isPaid: true })
      await createOrder(buyer, 'eur', { isPaid: true })
      await signedInAs(buyer)

      await page.goto(`/${locale}/dashboard`)

      await expect(page.getByText(buyer.email, { exact: true })).toHaveCount(2)
      await expect(page.getByTestId('orders-limited')).toHaveCount(0)
    })
  })
}
