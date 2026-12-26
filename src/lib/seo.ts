import type { Metadata, MetadataRoute } from 'next'
import { getTranslations } from 'next-intl/server'
import { routing, type AppLocale } from '@/i18n/routing'

const DEFAULT_SITE_URL = 'http://localhost:3000'
const OPEN_GRAPH_LOCALES: Record<AppLocale, string> = { es: 'es_ES', en: 'en_US' }
const SOCIAL_IMAGE = { url: '/opengraph-image.png', width: 1200, height: 630 }
const PUBLIC_PATHNAMES = ['/', '/configure/upload'] as const

export type SeoPage = 'home' | 'upload' | 'design' | 'preview' | 'orders' | 'thankYou' | 'dashboard' | 'privacy'

export function getMetadataBase(value: string | undefined = process.env.NEXT_PUBLIC_SERVER_URL): URL | undefined {
  if (!value) return undefined

  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : undefined
  } catch {
    return undefined
  }
}

export function localeAlternates(pathname: string): { languages: Record<'es' | 'en' | 'x-default', string> } {
  const suffix = pathname === '/' ? '' : pathname
  const localized = Object.fromEntries(routing.locales.map((locale) => [locale, `/${locale}${suffix}`])) as Record<
    (typeof routing.locales)[number],
    string
  >

  return { languages: { ...localized, 'x-default': pathname } }
}

function localizedPath(locale: AppLocale, pathname: string): string {
  return `/${locale}${pathname === '/' ? '' : pathname}`
}

export function getSiteUrl(value: string | undefined = process.env.NEXT_PUBLIC_SERVER_URL): string {
  return getMetadataBase(value)?.origin ?? DEFAULT_SITE_URL
}

type PageMetadataInput = {
  locale: AppLocale
  title: string
  description: string
  siteName: string
  /** Pathname without locale. Omit it to skip canonical, alternates and the Open Graph url. */
  pathname?: string
  noindex?: boolean
}

export function buildPageMetadata({ locale, title, description, siteName, pathname, noindex }: PageMetadataInput): Metadata {
  const canonical = pathname === undefined ? undefined : localizedPath(locale, pathname)

  return {
    title,
    description,
    ...(pathname === undefined ? {} : { alternates: { canonical: localizedPath(locale, pathname), ...localeAlternates(pathname) } }),
    robots: noindex ? { index: false, follow: false } : { index: true, follow: true },
    openGraph: {
      type: 'website',
      siteName,
      title,
      description,
      locale: OPEN_GRAPH_LOCALES[locale],
      images: [SOCIAL_IMAGE],
      ...(canonical === undefined ? {} : { url: canonical }),
    },
    twitter: { card: 'summary_large_image', title, description, images: [SOCIAL_IMAGE.url] },
  }
}

export async function getPageMetadata(
  locale: string,
  page: SeoPage,
  options: { pathname?: string; noindex?: boolean } = {},
): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: 'common.meta' })

  return buildPageMetadata({
    locale: locale as AppLocale,
    title: t(`pages.${page}`),
    description: t('description'),
    siteName: t('title'),
    ...options,
  })
}

export function buildRobots(siteUrl: string): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: '/api/' },
    sitemap: `${siteUrl}/sitemap.xml`,
  }
}

export function buildSitemap(siteUrl: string): MetadataRoute.Sitemap {
  return PUBLIC_PATHNAMES.flatMap((pathname) => {
    const languages = Object.fromEntries(
      routing.locales.map((locale) => [locale, `${siteUrl}${localizedPath(locale, pathname)}`]),
    )

    return routing.locales.map((locale) => ({
      url: `${siteUrl}${localizedPath(locale, pathname)}`,
      alternates: { languages },
    }))
  })
}
