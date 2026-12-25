import type { Metadata } from 'next'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages, setRequestLocale } from 'next-intl/server'
import type { ReactNode } from 'react'
import { getPageMetadata } from '@/lib/seo'

type ThankYouLayoutProps = {
  children: ReactNode
  params: Promise<{ locale: string }>
}

export async function generateMetadata({ params }: Pick<ThankYouLayoutProps, 'params'>): Promise<Metadata> {
  const { locale } = await params

  return getPageMetadata(locale, 'thankYou', { noindex: true })
}

export default async function ThankYouLayout({ children, params }: ThankYouLayoutProps) {
  const { locale } = await params
  setRequestLocale(locale)
  const { common, thankYou, orders } = await getMessages()

  return (
    <NextIntlClientProvider messages={{ common, thankYou, orders }}>
      {children}
    </NextIntlClientProvider>
  )
}
