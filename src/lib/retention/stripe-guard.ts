import type Stripe from 'stripe'
import { STRIPE_SESSION_LIMIT } from '@/config/retention'
import type { RetentionErrorCode } from './types'

export type StripeSessions = Pick<Stripe.Checkout.SessionsResource, 'list' | 'retrieve'>

/** `unreconciled`: cobrado en Stripe y sin pagar en la base. */
export type SessionVerdict = 'releasable' | 'protected' | 'unreconciled'

type GuardedOrder = { id: string; stripeSessionId: string | null }

export type StripeGuard =
  | { errorCode: RetentionErrorCode }
  | { check: (order: GuardedOrder) => Promise<SessionVerdict> }

const PAGE_SIZE = 100
// Margen por si el reloj de Stripe va por detrás del de la base: ampliar la lista solo protege más.
const CLOCK_SKEW_SECONDS = 3_600

// Devuelve los pedidos que nombra la lista completa, o `null` si supera el máximo que se revisa.
async function listedOrderIds(
  sessions: StripeSessions,
  params: Stripe.Checkout.SessionListParams,
): Promise<Set<string> | null> {
  const orderIds = new Set<string>()
  let total = 0
  let startingAfter: string | undefined
  for (;;) {
    const page = await sessions.list({
      ...params, limit: PAGE_SIZE, ...(startingAfter ? { starting_after: startingAfter } : {}),
    })
    total += page.data.length
    if (total > STRIPE_SESSION_LIMIT || (page.has_more && total >= STRIPE_SESSION_LIMIT)) return null
    for (const { metadata } of page.data) {
      if (metadata?.orderId) orderIds.add(metadata.orderId)
    }
    if (!page.has_more) return orderIds
    startingAfter = page.data.at(-1)?.id
    // Sin cursor no se puede leer el resto: la lista incompleta no sirve para decidir.
    if (!startingAfter) throw new Error('Incomplete session list')
  }
}

export async function loadStripeGuard(sessions: StripeSessions, since: Date): Promise<StripeGuard> {
  let open: Set<string> | null
  let complete: Set<string> | null
  try {
    // Primero las abiertas: una sesión que se completa entre las dos consultas aparece en la segunda.
    open = await listedOrderIds(sessions, { status: 'open' })
    if (!open) return { errorCode: 'stripe_too_many_sessions' }
    const gte = Math.floor(since.getTime() / 1000) - CLOCK_SKEW_SECONDS
    complete = await listedOrderIds(sessions, { status: 'complete', created: { gte } })
    if (!complete) return { errorCode: 'stripe_too_many_sessions' }
  } catch {
    return { errorCode: 'stripe_unavailable' }
  }

  return {
    async check({ id, stripeSessionId }) {
      if (complete.has(id)) return 'unreconciled'
      if (open.has(id)) return 'protected'
      if (!stripeSessionId) return 'releasable'
      try {
        const { status } = await sessions.retrieve(stripeSessionId)
        if (status === 'expired') return 'releasable'
        return status === 'complete' ? 'unreconciled' : 'protected'
      } catch {
        return 'protected'
      }
    },
  }
}
