import { db } from '@/db'
import { retentionHealth } from '@/lib/retention/health'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const NOT_CACHED = { 'Cache-Control': 'no-store' }
// La CDN responde sin ejecutar la función, para no mantener despierta la base.
const CACHED = { 'Cache-Control': 'public, max-age=0, s-maxage=1800' }

export async function GET(request: Request): Promise<Response> {
  // Con parámetros (`?x=1`, `?x=2`…) se esquivaría la caché.
  if (new URL(request.url).search) return new Response(null, { status: 400, headers: NOT_CACHED })

  try {
    const retention = await retentionHealth(db, new Date())
    return Response.json({ database: 'ok', retention }, { headers: CACHED })
  } catch {
    // Sin el error: podría incluir el servidor de la base.
    console.error('Health check failed')
    return Response.json({ database: 'error', retention: 'unknown' }, { status: 503, headers: NOT_CACHED })
  }
}
