import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { cookies } from 'next/headers'
import { getSessionUser } from '@/lib/auth/session'
import { isValidOwnerToken, OWNER_COOKIE } from './owner-cookie'

type ConfigurationOwner = { userId: string | null; tokenHash: string | null }

export function hashOwnerToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export async function getConfigurationOwner(): Promise<ConfigurationOwner> {
  const [user, cookieStore] = await Promise.all([getSessionUser(), cookies()])
  const token = cookieStore.get(OWNER_COOKIE)?.value
  return { userId: user?.id ?? null, tokenHash: isValidOwnerToken(token) ? hashOwnerToken(token) : null }
}

export function ownerWhere({ userId, tokenHash }: ConfigurationOwner) {
  const matches: Prisma.ConfigurationWhereInput[] = []
  if (userId) matches.push({ userId })
  if (tokenHash) {
    matches.push(userId ? { userId: null, guestTokenHash: tokenHash } : { guestTokenHash: tokenHash })
  }
  // An empty OR matches no configurations, including legacy rows without an owner.
  return { OR: matches }
}

export function editableWhere(owner: ConfigurationOwner) {
  return { ...ownerWhere(owner), Order: { none: { isPaid: true } } }
}
