export type ParsedFileUrl = { kind: 'key'; key: string } | { kind: 'local' } | { kind: 'unknown' }

const MAX_KEY_LENGTH = 300

// Devuelve el segmento de la clave solo si la URL tiene una de las formas conocidas de UploadThing.
function keySegment({ protocol, host, pathname }: URL): string | undefined {
  if (protocol !== 'https:') return
  const [, prefix, ...rest] = pathname.split('/')
  if (prefix === 'f' && rest.length === 1) {
    if (host === 'utfs.io' || host === 'uploadthing.com' || /^[a-z0-9-]+\.ufs\.sh$/.test(host)) return rest[0]
  }
  if (prefix === 'a' && rest.length === 2 && rest[0]) {
    if (host === 'utfs.io' || host === 'ufs.sh') return rest[1]
  }
}

export function parseFileUrl(url: string): ParsedFileUrl {
  if (url.startsWith('/samples/')) return { kind: 'local' }
  try {
    const key = decodeURIComponent(keySegment(new URL(url)) ?? '')
    if (key && !key.includes('/') && key.length <= MAX_KEY_LENGTH) return { kind: 'key', key }
  } catch {
    // No es una URL o la clave está mal codificada.
  }
  return { kind: 'unknown' }
}
