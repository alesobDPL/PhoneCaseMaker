import type { PrismaClient, RetentionRun } from '@prisma/client'
import { RUN_BUDGET_MS } from '@/config/retention'
import { orphanMode, retentionMode } from './mode'
import { reconcileOrphans } from './orphan-files'
import { purgeConfigurations } from './purge-configurations'
import { purgeFiles } from './purge-files'
import { purgeOrders } from './purge-orders'
import type { StripeSessions } from './stripe-guard'
import type { FileStore, RetentionErrorCode } from './types'

type Dependencies = {
  db: PrismaClient
  sessions: StripeSessions
  files: FileStore
  env: NodeJS.ProcessEnv
  now: Date
}

/**
 * Encadena las cuatro fases y guarda el resumen. Los conteos de una simulación coinciden con los
 * de una ejecución real sobre los mismos datos.
 */
export async function runRetention({ db, sessions, files, env, now }: Dependencies): Promise<RetentionRun> {
  const mode = retentionMode(env)
  const orphans = orphanMode(env)
  // La fila se crea al empezar: una ejecución cortada queda con `finishedAt` nulo.
  const { id } = await db.retentionRun.create({ data: { mode, orphanMode: orphans, startedAt: now } })
  const ctx = { db, now, mode, deadline: Date.now() + RUN_BUDGET_MS }
  const errorCodes = new Set<RetentionErrorCode>()

  // Una fase que falla no detiene a las demás. El error no se registra: podría incluir claves o URL.
  async function runPhase<T extends { errorCode?: RetentionErrorCode }>(
    phase: string, run: () => Promise<T>,
  ): Promise<T | undefined> {
    let result: T | undefined
    let errorCode: RetentionErrorCode | undefined
    try {
      result = await run()
      errorCode = result.errorCode
    } catch {
      errorCode = 'unexpected'
    }
    if (errorCode) errorCodes.add(errorCode)
    if (errorCode === 'unexpected') console.error('Retention phase failed', { phase })
    return result
  }

  const due = await runPhase('files', () => purgeFiles({ ...ctx, files }))
  const orders = await runPhase('orders', () => purgeOrders({ ...ctx, sessions }))
  const configurations = await runPhase('configurations', () =>
    purgeConfigurations({ ...ctx, clearedOrderIds: orders?.clearedOrderIds ?? [] }))
  const loose = await runPhase('orphans', () => reconcileOrphans({ ...ctx, files, orphanMode: orphans }))

  // En simulación nada se borra: la cifra es la de lo que se habría borrado.
  const simulated = mode !== 'delete'
  const counts = {
    ordersEligible: orders?.eligible ?? 0,
    ordersDeleted: (simulated ? orders?.clearedOrderIds.length : orders?.deleted) ?? 0,
    ordersBlocked: orders?.blocked ?? 0,
    configurationsEligible: configurations?.eligible ?? 0,
    configurationsDeleted: (simulated ? configurations?.eligible : configurations?.deleted) ?? 0,
    filesDue: due?.due ?? 0,
    filesDeleted: due?.deleted ?? 0,
    filesFailed: due?.failed ?? 0,
    filesStillReferenced: due?.stillReferenced ?? 0,
    orphansFound: loose?.found ?? 0,
    orphansQueued: loose?.queued ?? 0,
    errorCodes: Array.from(errorCodes),
  }
  console.info('Retention run', { mode, orphanMode: orphans, ...counts })
  return db.retentionRun.update({ where: { id }, data: { ...counts, finishedAt: new Date() } })
}
