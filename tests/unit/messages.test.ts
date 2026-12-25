import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NAMESPACES } from '@/i18n/namespaces'

type Messages = { [key: string]: string | Messages }

const commonKeys = [
  'nav.orders',
  'nav.createCase',
  'nav.openMenu',
  'nav.closeMenu',
  'dialog.close',
  'locale.label',
  'currency.label',
  'currency.usd',
  'currency.eur',
  'currency.clp',
  'authCallback.errorTitle',
  'authCallback.errorDescription',
  'authCallback.retry',
]

const newKeys = {
  common: [
    'skipToContent',
    'meta.pages.home',
    'meta.pages.upload',
    'meta.pages.design',
    'meta.pages.preview',
    'meta.pages.orders',
    'meta.pages.thankYou',
    'meta.pages.dashboard',
    'error.title',
    'error.description',
    'error.retry',
    'loading',
    'toast.close',
  ],
  configure: [
    'design.controls.label',
    'design.controls.moveUp',
    'design.controls.moveDown',
    'design.controls.moveLeft',
    'design.controls.moveRight',
    'design.controls.zoomIn',
    'design.controls.zoomOut',
    'design.controls.reset',
    'design.imageLoadError.title',
    'design.imageLoadError.description',
    'design.imageLoadError.retry',
    'upload.heading',
    'upload.dropzoneAria',
    'upload.progressAria',
    'preview.redirecting',
  ],
  'thank-you': ['payment.delayed', 'payment.retry', 'viewOrders'],
} as const

function flatten(messages: Messages, prefix = ''): Record<string, string> {
  return Object.fromEntries(Object.entries(messages).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof value === 'string' ? [[path, value]] : Object.entries(flatten(value, path))
  }))
}

function readMessages(locale: 'es' | 'en', namespace: (typeof NAMESPACES)[number]) {
  const path = resolve('messages', locale, `${namespace}.json`)
  return flatten(JSON.parse(readFileSync(path, 'utf8')))
}

function placeholders(message: string) {
  return [...new Set(message.match(/\{\s*[\w-]+\s*\}/g)?.map((match) => match.slice(1, -1).trim()))].sort()
}

describe('message catalogs', () => {
  it.each(NAMESPACES)('has matching keys and placeholders in %s', (namespace) => {
    const es = readMessages('es', namespace)
    const en = readMessages('en', namespace)

    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort())

    for (const key of Object.keys(es)) {
      expect(es[key].trim(), `es.${namespace}.${key}`).not.toBe('')
      expect(en[key].trim(), `en.${namespace}.${key}`).not.toBe('')
      expect(placeholders(es[key]), `${namespace}.${key}`).toEqual(placeholders(en[key]))
    }
  })

  it.each(['es', 'en'] as const)('includes the common interface keys in %s', (locale) => {
    expect(Object.keys(readMessages(locale, 'common'))).toEqual(expect.arrayContaining(commonKeys))
  })

  it.each(['es', 'en'] as const)('includes the shared text keys of audit lot 0 in %s', (locale) => {
    for (const [namespace, keys] of Object.entries(newKeys)) {
      const messages = readMessages(locale, namespace as (typeof NAMESPACES)[number])
      for (const key of keys) {
        expect(messages[key]?.trim(), `${locale}.${namespace}.${key}`).toBeTruthy()
      }
    }
  })

  it.each(['es', 'en'] as const)('mentions WebP in the accepted formats errors in %s', (locale) => {
    const messages = readMessages(locale, 'configure')
    expect(messages['uploadErrors.invalidFile.description']).toMatch(/WebP/)
    expect(messages['uploadErrors.unsupportedType.description']).toMatch(/WebP/)
  })
})
