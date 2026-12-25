import type { Metadata } from 'next'
import { Recursive } from 'next/font/google'
import { notFound } from 'next/navigation'
import { hasLocale, NextIntlClientProvider } from 'next-intl'
import { getMessages, getTranslations, setRequestLocale } from 'next-intl/server'
import type { ReactNode } from 'react'
import Footer from '@/components/Footer'
import Navbar from '@/components/Navbar'
import Providers from '@/components/Providers'
import { Toaster } from '@/components/ui/toaster'
import { routing } from '@/i18n/routing'
import { getMetadataBase, getPageMetadata } from '@/lib/seo'

const recursive = Recursive({ subsets: ['latin'] })

type LocaleParams = { params: Promise<{ locale: string }> }

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }))
}

export async function generateMetadata({ params }: LocaleParams): Promise<Metadata> {
  const { locale } = await params
  if (!hasLocale(routing.locales, locale)) notFound()

  return {
    ...(await getPageMetadata(locale, 'home')),
    metadataBase: getMetadataBase(),
  }
}

export default async function LocaleLayout({ children, params }: LocaleParams & { children: ReactNode }) {
  const { locale } = await params
  if (!hasLocale(routing.locales, locale)) notFound()
  setRequestLocale(locale)

  const [{ common }, t] = await Promise.all([getMessages(), getTranslations({ locale, namespace: 'common' })])

  return (
    <html lang={locale}>
      <body className={recursive.className}>
        <NextIntlClientProvider messages={{ common }}>
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-gray-900 focus:shadow-lg focus:ring-2 focus:ring-green-600"
          >
            {t('skipToContent')}
          </a>
          <Navbar />
          <div className="graini-light flex min-h-[calc(100vh-var(--nav-height))] flex-col">
            <main id="main-content" tabIndex={-1} className="flex flex-1 flex-col focus:outline-none">
              <div className="flex flex-1 flex-col">
                <Providers>{children}</Providers>
              </div>
            </main>
            <Footer />
          </div>
          <Toaster />
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
