import { describe, expect, it, vi } from 'vitest'
import { buildPageMetadata, buildRobots, buildSitemap, getMetadataBase, getSiteUrl, localeAlternates } from '@/lib/seo'

vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) => (key: string) =>
    `${namespace}.${key}@${locale}`,
}))

// The home page JSX is irrelevant here; stub what pulls in client-only modules.
vi.mock('@/i18n/navigation', () => ({ Link: () => null }))
vi.mock('@/components/Reviews', () => ({ Reviews: () => null }))
vi.mock('@/components/DemoBanner', () => ({ default: () => null }))
vi.mock('@/components/Phone', () => ({ default: () => null }))

describe('getMetadataBase', () => {
  it('returns a URL for a valid http origin', () => {
    const base = getMetadataBase('http://localhost:3000')

    expect(base).toBeInstanceOf(URL)
    expect(base?.origin).toBe('http://localhost:3000')
  })

  it('returns a URL for a valid https origin', () => {
    expect(getMetadataBase('https://shop.example.com')?.origin).toBe('https://shop.example.com')
  })

  it.each([undefined, '', 'no es una url', 'ftp://x.test'])('returns undefined for %j without throwing', (value) => {
    expect(() => getMetadataBase(value)).not.toThrow()
    expect(getMetadataBase(value)).toBeUndefined()
  })
})

describe('localeAlternates', () => {
  it('maps the home page to each locale and the bare root', () => {
    expect(localeAlternates('/')).toEqual({ languages: { es: '/es', en: '/en', 'x-default': '/' } })
  })

  it('prefixes nested paths with each locale and leaves x-default unprefixed', () => {
    expect(localeAlternates('/configure/upload')).toEqual({
      languages: {
        es: '/es/configure/upload',
        en: '/en/configure/upload',
        'x-default': '/configure/upload',
      },
    })
  })
})

describe('buildPageMetadata', () => {
  const base = { title: 'Sube tu imagen', description: 'Descripción', siteName: 'caseMaker' }

  it('sets title, canonical and the language alternates for an indexable page', () => {
    const metadata = buildPageMetadata({ ...base, locale: 'es', pathname: '/configure/upload' })

    expect(metadata.title).toBe('Sube tu imagen')
    expect(metadata.description).toBe('Descripción')
    expect(metadata.alternates).toEqual({
      canonical: '/es/configure/upload',
      languages: { es: '/es/configure/upload', en: '/en/configure/upload', 'x-default': '/configure/upload' },
    })
    expect(metadata.robots).toEqual({ index: true, follow: true })
  })

  it('uses the locale prefix in the canonical of each language', () => {
    expect(buildPageMetadata({ ...base, locale: 'en', pathname: '/' }).alternates?.canonical).toBe('/en')
    expect(buildPageMetadata({ ...base, locale: 'es', pathname: '/' }).alternates?.canonical).toBe('/es')
  })

  it('fills Open Graph and Twitter cards from the same texts', () => {
    const metadata = buildPageMetadata({ ...base, locale: 'en', pathname: '/configure/upload' })

    expect(metadata.openGraph).toMatchObject({
      type: 'website',
      siteName: 'caseMaker',
      title: 'Sube tu imagen',
      description: 'Descripción',
      url: '/en/configure/upload',
      locale: 'en_US',
      images: [{ url: '/opengraph-image.png', width: 1200, height: 630 }],
    })
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image', title: 'Sube tu imagen', description: 'Descripción', images: ['/opengraph-image.png'] })
  })

  it('marks private pages as noindex and nofollow without a canonical', () => {
    const metadata = buildPageMetadata({ ...base, locale: 'es', noindex: true })

    expect(metadata.robots).toEqual({ index: false, follow: false })
    expect(metadata.alternates).toBeUndefined()
  })
})

describe('buildRobots', () => {
  it('allows public pages, blocks the API and points to the sitemap', () => {
    expect(buildRobots('https://shop.example.com')).toEqual({
      rules: { userAgent: '*', allow: '/', disallow: '/api/' },
      sitemap: 'https://shop.example.com/sitemap.xml',
    })
  })
})

describe('buildSitemap', () => {
  it('lists the home and upload pages in both languages with their alternates', () => {
    const entries = buildSitemap('https://shop.example.com')

    expect(entries.map((entry) => entry.url)).toEqual([
      'https://shop.example.com/es',
      'https://shop.example.com/en',
      'https://shop.example.com/es/configure/upload',
      'https://shop.example.com/en/configure/upload',
    ])
    expect(entries[2].alternates?.languages).toEqual({
      es: 'https://shop.example.com/es/configure/upload',
      en: 'https://shop.example.com/en/configure/upload',
    })
  })
})

describe('getSiteUrl', () => {
  it('uses the configured origin and falls back to localhost', () => {
    expect(getSiteUrl('https://shop.example.com/')).toBe('https://shop.example.com')
    expect(getSiteUrl(undefined)).toBe('http://localhost:3000')
  })
})

describe('route metadata', () => {
  const params = (locale: string) => ({ params: Promise.resolve({ locale }) })

  it('gives the home page a canonical, language alternates and Open Graph url', async () => {
    const { generateMetadata } = await import('@/app/[locale]/page')

    for (const locale of ['es', 'en']) {
      const metadata = await generateMetadata(params(locale))

      expect(metadata.title).toBe(`common.meta.pages.home@${locale}`)
      expect(metadata.alternates?.canonical).toBe(`/${locale}`)
      expect(metadata.alternates?.languages).toEqual({ es: '/es', en: '/en', 'x-default': '/' })
      expect(metadata.openGraph).toMatchObject({ url: `/${locale}` })
      expect(metadata.robots).toEqual({ index: true, follow: true })
    }
  })

  it('gives the privacy page its own title, canonical and language alternates', async () => {
    const { generateMetadata } = await import('@/app/[locale]/privacy/page')

    for (const locale of ['es', 'en']) {
      const metadata = await generateMetadata(params(locale))

      expect(metadata.title).toBe(`common.meta.pages.privacy@${locale}`)
      expect(metadata.alternates?.canonical).toBe(`/${locale}/privacy`)
      expect(metadata.alternates?.languages).toEqual({ es: '/es/privacy', en: '/en/privacy', 'x-default': '/privacy' })
      expect(metadata.robots).toEqual({ index: true, follow: true })
    }
  })

  it('gives the design and preview pages their own noindex titles', async () => {
    const design = await import('@/app/[locale]/configure/design/layout')
    const preview = await import('@/app/[locale]/configure/preview/layout')

    const designMetadata = await design.generateMetadata(params('es'))
    const previewMetadata = await preview.generateMetadata(params('es'))

    expect(designMetadata.title).toBe('common.meta.pages.design@es')
    expect(previewMetadata.title).toBe('common.meta.pages.preview@es')
    expect(designMetadata.title).not.toBe(previewMetadata.title)
    expect(designMetadata.robots).toEqual({ index: false, follow: false })
    expect(previewMetadata.robots).toEqual({ index: false, follow: false })
  })

  it('renders the children of the design and preview layouts unchanged', async () => {
    const design = await import('@/app/[locale]/configure/design/layout')
    const preview = await import('@/app/[locale]/configure/preview/layout')
    const children = 'contenido'

    expect(design.default({ children })).toBe(children)
    expect(preview.default({ children })).toBe(children)
  })
})
