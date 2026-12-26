'use client'

import MaxWidthWrapper from '@/components/MaxWidthWrapper'
import Phone from '@/components/Phone'
import { buttonVariants } from '@/components/ui/button'
import { Link } from '@/i18n/navigation'
import { formatMoney } from '@/lib/money'
import type { getOrderSummary } from '@/lib/orders/get-order-summary'
import { cn } from '@/lib/utils'
import { MODELS } from '@/validators/option-validators'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { Fragment, useEffect, useState } from 'react'
import { getPaymentStatus } from './actions'

type OrderSummary = Awaited<ReturnType<typeof getOrderSummary>>
type PollState = 'polling' | 'error' | 'delayed'

const POLL_INTERVAL_MS = 2_000
const POLL_WINDOW_MS = 120_000
const MAX_CONSECUTIVE_FAILURES = 3
const actionClassName = 'min-h-touch min-w-touch duration-150 focus-visible:ring-2'

function addressLines({ name, street, city, state, postalCode, country }: NonNullable<OrderSummary['shippingAddress']>) {
  const region = [city, state].map((part) => part?.trim()).filter(Boolean).join(', ')
  const cityLine = [region, postalCode.trim()].filter(Boolean).join(' ')
  return [name, street, cityLine, country].map((line) => line.trim()).filter(Boolean)
}

export default function ThankYou({ order }: { order: OrderSummary }) {
  const locale = useLocale()
  const t = useTranslations('thankYou')
  const orders = useTranslations('orders')
  const router = useRouter()
  const [pollState, setPollState] = useState<PollState>('polling')
  const [round, setRound] = useState(0)

  useEffect(() => {
    if (order.isPaid) return

    let active = true
    let inFlight = false
    let failures = 0
    const stop = () => {
      active = false
      clearInterval(interval)
      clearTimeout(deadline)
    }
    const interval = setInterval(async () => {
      if (!active || inFlight) return
      inFlight = true
      try {
        const { isPaid } = await getPaymentStatus({ orderId: order.id })
        if (!active) return
        failures = 0
        // Keep polling: the effect stops itself once the refreshed order arrives paid.
        if (isPaid) router.refresh()
      } catch {
        if (!active) return
        failures += 1
        if (failures >= MAX_CONSECUTIVE_FAILURES) {
          stop()
          setPollState('error')
        }
      } finally {
        inFlight = false
      }
    }, POLL_INTERVAL_MS)
    const deadline = setTimeout(() => {
      stop()
      setPollState('delayed')
    }, POLL_WINDOW_MS)

    return stop
  }, [order.id, order.isPaid, round, router])

  function checkAgain() {
    setPollState('polling')
    setRound((current) => current + 1)
    router.refresh()
  }

  if (!order.isPaid) {
    return (
      <MaxWidthWrapper className='py-20 text-center'>
        <h1 className='text-3xl font-bold tracking-tight'>{t('title')}</h1>
        <p role='status' className='mt-4 text-zinc-600'>
          {t(pollState === 'error' ? 'payment.error' : pollState === 'delayed' ? 'payment.delayed' : 'payment.pending')}
        </p>
        {pollState === 'polling' ? null : (
          <div className='mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row'>
            <button type='button' className={cn(buttonVariants(), actionClassName)} onClick={checkAgain}>
              {t('payment.retry')}
            </button>
            <Link href='/orders' className={cn(buttonVariants({ variant: 'outline' }), actionClassName)}>
              {t('viewOrders')}
            </Link>
          </div>
        )}
      </MaxWidthWrapper>
    )
  }

  const { configuration, shippingAddress } = order
  const { material, finish } = configuration
  const model = MODELS.options.find(({ value }) => value === configuration.model)?.label

  return (
    <MaxWidthWrapper className='py-16 sm:py-20'>
      <h1 className='text-3xl font-bold tracking-tight sm:text-4xl'>{t('title')}</h1>
      <p role='status' className='mt-3 text-green-700'>{t('payment.confirmed')}</p>
      <p className='mt-2 break-all text-sm text-zinc-500'>{t('orderNumber', { id: order.id })}</p>

      <div className='mt-10 grid gap-10 sm:grid-cols-[180px_1fr]'>
        {configuration.croppedImageUrl ? (
          <Phone
            imgSrc={configuration.croppedImageUrl}
            role='img'
            aria-label={orders('card.preview')}
            className='mx-auto w-44'
          />
        ) : null}
        <div>
          <h2 className='text-xl font-semibold'>
            {model ? t('modelTitle', { model }) : orders('card.unknownModelTitle')}
          </h2>
          <dl className='mt-5 grid max-w-md grid-cols-2 gap-3 text-sm'>
            <dt className='text-zinc-600'>{t('material')}</dt>
            <dd>{material ? orders(`options.material.${material}`) : orders('options.unspecified')}</dd>
            <dt className='text-zinc-600'>{t('finish')}</dt>
            <dd>{finish ? orders(`options.finish.${finish}`) : orders('options.unspecified')}</dd>
            <dt className='font-semibold'>{t('total')}</dt>
            <dd className='font-semibold'>{formatMoney(order.amountCents, order.currency, locale)}</dd>
          </dl>
          {shippingAddress ? (
            <section className='mt-8' aria-label={t('shippingAddress')}>
              <h2 className='font-semibold'>{t('shippingAddress')}</h2>
              <address className='mt-3 text-sm not-italic leading-6 text-zinc-600'>
                {addressLines(shippingAddress).map((line, index) => (
                  <Fragment key={index}>
                    {index > 0 ? <br /> : null}
                    {line}
                  </Fragment>
                ))}
              </address>
            </section>
          ) : null}
        </div>
      </div>
    </MaxWidthWrapper>
  )
}
