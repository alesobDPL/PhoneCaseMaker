import { Prisma } from '@prisma/client'
import { db } from '@/db'
import { getSessionUser } from './session'

export type EnsuredUser = { id: string; email: string }

/**
 * Returns the verified session user, creating its User row on first sight.
 * Idempotent and safe under concurrent calls (upsert by the Kinde id).
 * Returns null when there is no session or the token carries no email.
 */
export async function ensureSessionUser(): Promise<EnsuredUser | null> {
  const user = await getSessionUser()
  if (!user?.id || !user.email) return null
  const { id, email } = user

  try {
    await db.user.upsert({ where: { id }, create: { id, email }, update: {} })
  } catch (error) {
    // A concurrent insert may still win the race; the row then exists.
    const isUniqueRace = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
    if (!isUniqueRace || !(await db.user.findUnique({ where: { id }, select: { id: true } }))) throw error
  }
  return { id, email }
}
