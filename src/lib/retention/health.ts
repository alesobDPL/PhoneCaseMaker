import type { PrismaClient } from '@prisma/client'
import { RETENTION_STALE_MS } from '@/config/retention'
import { NOTICE_CODES } from './types'

/** Correcta: terminada y sin códigos, o solo con avisos. Vale también en simulación. */
export async function retentionHealth(db: PrismaClient, now: Date): Promise<'ok' | 'pending' | 'failing'> {
  const cutoff = new Date(now.getTime() - RETENTION_STALE_MS)
  const recent = await db.retentionRun.findMany({
    where: { startedAt: { gte: cutoff }, finishedAt: { not: null } },
    select: { errorCodes: true },
  })
  if (recent.some(run => run.errorCodes.every(code => NOTICE_CODES.includes(code)))) return 'ok'

  const older = await db.retentionRun.findFirst({
    where: { startedAt: { lt: cutoff } },
    select: { id: true },
  })
  return older ? 'failing' : 'pending'
}
