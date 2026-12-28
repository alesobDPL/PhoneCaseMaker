import { createHash, timingSafeEqual } from 'node:crypto'
import { UTApi } from 'uploadthing/server'
import { db } from '@/db'
import { runRetention } from '@/lib/retention/run-retention'
import { NOTICE_CODES } from '@/lib/retention/types'
import { stripe } from '@/lib/stripe'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const sha256 = (value: string) => createHash('sha256').update(value).digest()

// Se comparan los hashes: así ambos valores miden lo mismo y el tiempo no delata el secreto.
function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  const authorization = request.headers.get('authorization')
  if (!secret || !authorization) return false
  return timingSafeEqual(sha256(authorization), sha256(`Bearer ${secret}`))
}

export async function GET(request: Request): Promise<Response> {
  if (!isAuthorized(request)) return new Response(null, { status: 401 })

  const run = await runRetention({
    db, sessions: stripe.checkout.sessions, files: new UTApi(), env: process.env, now: new Date(),
  })
  const failed = run.errorCodes.some(code => !NOTICE_CODES.includes(code))
  return Response.json(run, { status: failed ? 500 : 200 })
}
