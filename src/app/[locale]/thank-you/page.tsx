import { LoginLink } from '@kinde-oss/kinde-auth-nextjs/components'
import MaxWidthWrapper from '@/components/MaxWidthWrapper'
import { buttonVariants } from '@/components/ui/button'
import { getSessionUser } from '@/lib/auth/session'
import { getOrderSummary } from '@/lib/orders/get-order-summary'
import { parseOrderIdParam } from '@/lib/orders/parse-order-id-param'
import { cn } from '@/lib/utils'
import { getTranslations, setRequestLocale } from 'next-intl/server'
import { notFound } from 'next/navigation'
import ThankYou from './ThankYou'

interface PageProps {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

export default async function ThankYouPage({ params, searchParams }: PageProps) {
  const { locale } = await params
  setRequestLocale(locale)
  const orderId = parseOrderIdParam((await searchParams).orderId)
  if (!orderId) notFound()

  const user = await getSessionUser()
  if (!user) {
    // Same screen whether or not the order exists: nothing is read from the database.
    const t = await getTranslations('thankYou')
    return (
      <div data-testid='thank-you-signed-out'>
        <MaxWidthWrapper className='py-20 text-center'>
          <h1 className='text-3xl font-bold tracking-tight'>{t('signedOut.title')}</h1>
          <p className='mt-4 text-zinc-600'>{t('signedOut.description')}</p>
          <LoginLink
            className={cn(buttonVariants(), 'mt-8 min-h-touch min-w-touch duration-150 focus-visible:ring-2')}
            postLoginRedirectURL={`${process.env.NEXT_PUBLIC_SERVER_URL}/${locale}/thank-you?orderId=${encodeURIComponent(orderId)}`}
          >
            {t('signedOut.signIn')}
          </LoginLink>
        </MaxWidthWrapper>
      </div>
    )
  }

  const order = await getOrderSummary(orderId, user.id)
  return <ThankYou order={order} />
}
