const MAX_BODY_BYTES = 16 * 1024
const MAX_REPORTS = 10

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function directiveName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim().split(/\s+/, 1)[0] ?? ''
  return /^[a-z][a-z-]{0,63}$/.test(name) ? name : null
}

function blockedOrigin(value: unknown): string {
  if (typeof value !== 'string' || value === '') return 'unknown'
  if (/^[a-z][a-z-]{0,31}$/.test(value)) return value
  try {
    const url = new URL(value)
    if (['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) return `${url.protocol}//${url.host}`
    const scheme = url.protocol.slice(0, -1)
    return /^[a-z][a-z-]{0,31}$/.test(scheme) ? scheme : 'unknown'
  } catch {
    return 'unknown'
  }
}

function fromLegacy(report: Json) {
  const directive = directiveName(report['effective-directive']) ?? directiveName(report['violated-directive'])
  return directive ? { directive, blocked: blockedOrigin(report['blocked-uri']) } : null
}

function fromReportingApi(report: Json) {
  const body = report.body
  if (report.type !== 'csp-violation' || !isObject(body)) return null
  const directive = directiveName(body.effectiveDirective) ?? directiveName(body.violatedDirective)
  return directive ? { directive, blocked: blockedOrigin(body.blockedURL) } : null
}

function extract(payload: unknown) {
  if (Array.isArray(payload)) {
    const reports = payload.slice(0, MAX_REPORTS)
      .map(item => (isObject(item) ? fromReportingApi(item) : null))
      .filter(item => item !== null)
    return reports.length > 0 ? reports : null
  }
  if (isObject(payload) && isObject(payload['csp-report'])) {
    const report = fromLegacy(payload['csp-report'])
    return report ? [report] : null
  }
  return null
}

async function readLimited(req: Request): Promise<string | null> {
  const declared = Number(req.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null
  if (!req.body) return ''

  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

export async function POST(req: Request): Promise<Response> {
  const text = await readLimited(req)
  if (text === null) return new Response(null, { status: 413 })

  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    return new Response(null, { status: 400 })
  }

  const reports = extract(payload)
  if (!reports) return new Response(null, { status: 400 })

  for (const { directive, blocked } of reports) {
    console.warn('CSP violation', { directive, blocked })
  }
  return new Response(null, { status: 204 })
}
