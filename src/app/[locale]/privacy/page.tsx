import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import MaxWidthWrapper from '@/components/MaxWidthWrapper'
import { getPageMetadata } from '@/lib/seo'

type PrivacyPageProps = { params: Promise<{ locale: string }> }

const SECTIONS = [
  { id: 'stored', paragraphs: ['images', 'account', 'orders'] },
  { id: 'payments', paragraphs: ['body'] },
  { id: 'cookies', paragraphs: ['body'] },
  { id: 'access', paragraphs: ['body'] },
  { id: 'retention', paragraphs: ['body'] },
] as const

export async function generateMetadata({ params }: PrivacyPageProps): Promise<Metadata> {
  const { locale } = await params

  return getPageMetadata(locale, 'privacy', { pathname: '/privacy' })
}

export default async function PrivacyPage({ params }: PrivacyPageProps) {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'privacy' })

  return (
    <MaxWidthWrapper className="py-16">
      <h1 className="text-3xl font-bold tracking-tight text-gray-900 md:text-4xl">{t('title')}</h1>
      <p className="mt-6 max-w-prose text-lg text-gray-700">{t('intro')}</p>

      {SECTIONS.map(({ id, paragraphs }) => (
        <section key={id} className="mt-10">
          <h2 className="text-xl font-semibold text-gray-900">{t(`${id}.title`)}</h2>
          {paragraphs.map((paragraph) => (
            <p key={paragraph} className="mt-3 max-w-prose text-gray-700">
              {t(`${id}.${paragraph}`)}
            </p>
          ))}
        </section>
      ))}
    </MaxWidthWrapper>
  )
}
