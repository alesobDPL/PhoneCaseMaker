import type { PrismaClient } from '@prisma/client'
import type { UTApi } from 'uploadthing/server'
import type { RetentionMode } from './mode'

// `deadline` es una marca de `Date.now()`.
export type PhaseContext = { db: PrismaClient; now: Date; mode: RetentionMode; deadline: number }

export type FileStore = Pick<UTApi, 'deleteFiles' | 'listFiles'>

export type RetentionErrorCode =
  | 'stripe_unavailable'
  | 'stripe_too_many_sessions'
  | 'files_unavailable'
  | 'unparsed_url'
  | 'reference_mismatch'
  | 'listing_incomplete'
  | 'no_references'
  | 'budget_exhausted'
  | 'unexpected'

// Avisos: se guardan en `errorCodes`, pero no son un fallo.
export const NOTICE_CODES: readonly string[] = ['no_references'] satisfies RetentionErrorCode[]
