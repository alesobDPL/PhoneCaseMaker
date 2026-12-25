import MaxWidthWrapper from '@/components/MaxWidthWrapper'
import Steps from '@/components/Steps'
import type { Metadata } from 'next'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages } from 'next-intl/server'
import type { ReactNode } from 'react'
import { getPageMetadata } from '@/lib/seo'

type ConfigureLayoutProps = { children: ReactNode; params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: Pick<ConfigureLayoutProps, 'params'>): Promise<Metadata> {
  const { locale } = await params

  return getPageMetadata(locale, 'design', { noindex: true })
}

const layout = async ({ children }: { children: ReactNode }) => {
  const messages = await getMessages()

  return (
    <NextIntlClientProvider messages={{ common: messages.common, configure: messages.configure }}>
      <MaxWidthWrapper className='flex flex-1 flex-col'>
        <Steps />
        {children}
      </MaxWidthWrapper>
    </NextIntlClientProvider>
  )
}

export default layout
