import { describe, expect, it } from 'vitest'
import { parseFileUrl } from '@/lib/retention/file-keys'

describe('parseFileUrl', () => {
  it.each([
    'https://utfs.io/f/abc123',
    'https://miapp.ufs.sh/f/abc123',
    'https://uploadthing.com/f/abc123',
    'https://utfs.io/a/miapp/abc123',
    'https://ufs.sh/a/miapp/abc123',
  ])('extrae la clave de %s', url => {
    expect(parseFileUrl(url)).toEqual({ kind: 'key', key: 'abc123' })
  })

  it('decodifica la clave', () => {
    expect(parseFileUrl('https://utfs.io/f/mi%20clave')).toEqual({ kind: 'key', key: 'mi clave' })
  })

  it('acepta claves de hasta 300 caracteres', () => {
    const key = 'k'.repeat(300)
    expect(parseFileUrl(`https://utfs.io/f/${key}`)).toEqual({ kind: 'key', key })
  })

  it('reconoce las imágenes de muestra como locales', () => {
    expect(parseFileUrl('/samples/case-1.jpg')).toEqual({ kind: 'local' })
  })

  it.each([
    'https://example.com/f/x',
    'http://utfs.io/f/x',
    'https://utfs.io.evil.com/f/x',
    'https://evil.com/utfs.io/f/x',
    'https://ufs.sh.evil.com/f/x',
    'https://evilufs.sh/f/x',
    'https://ufs.sh/f/x',
    'https://miapp.ufs.sh/a/miapp/x',
    'https://uploadthing.com/a/miapp/x',
    'https://utfs.io/f/',
    'https://utfs.io/f/a/b',
    'https://utfs.io/f/a%2Fb',
    'https://utfs.io/f/%E0%A4%A',
    'https://utfs.io/a/miapp/',
    `https://utfs.io/f/${'k'.repeat(301)}`,
    '/otra/case-1.jpg',
    'no es una url',
    '',
  ])('no interpreta %j', url => {
    expect(parseFileUrl(url)).toEqual({ kind: 'unknown' })
  })
})
