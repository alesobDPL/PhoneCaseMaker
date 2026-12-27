import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import enCommon from '../../messages/en/common.json'
import esCommon from '../../messages/es/common.json'

const navigation = vi.hoisted(() => ({ pathname: '/es' as string | null }))

vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname }))
vi.mock('next/font/google', () => ({ Recursive: () => ({ className: 'font-recursive' }) }))

import GlobalError from '@/app/global-error'

function render(pathname: string | null) {
  navigation.pathname = pathname
  const error = Object.assign(new Error('boom: select * from "User"'), { digest: 'digest-123456' })
  return renderToStaticMarkup(createElement(GlobalError, { error, reset: () => {} }))
}

describe('global-error', () => {
  beforeEach(() => {
    navigation.pathname = '/es'
  })

  it('renders its own html element and the Spanish texts for a /es route', () => {
    const html = render('/es/configure/preview')

    expect(html).toContain('<html lang="es"')
    expect(html).toContain('<body')
    expect(html).toContain(esCommon.error.title)
    expect(html).toContain(esCommon.error.description)
    expect(html).toContain(esCommon.error.retry)
  })

  it('renders the English texts for a /en route', () => {
    const html = render('/en/dashboard')

    expect(html).toContain('<html lang="en"')
    expect(html).toContain(enCommon.error.title)
    expect(html).toContain(enCommon.error.description)
    expect(html).toContain(enCommon.error.retry)
    expect(html).not.toContain(esCommon.error.title)
  })

  it.each([
    ['/es', esCommon],
    ['/en', enCommon],
  ])('names the document and applies the site font for %s', (pathname, common) => {
    const html = render(pathname)

    expect(html).toContain(`<title>${common.error.title}</title>`)
    expect(html).toContain('<body class="font-recursive"')
  })

  it.each([null, '', '/', '/fr/orders', '/english'])('falls back to Spanish for %j', (pathname) => {
    expect(render(pathname)).toContain('<html lang="es"')
  })

  it('never includes the error message or its digest', () => {
    const html = render('/en')

    expect(html).not.toContain('boom')
    expect(html).not.toContain('select * from')
    expect(html).not.toContain('digest-123456')
  })

  it('announces the failure and offers a native retry button', () => {
    const html = render('/en')

    expect(html).toContain('role="alert"')
    expect(html).toContain('data-testid="global-error"')
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>Try again<\/button>/)
  })
})
