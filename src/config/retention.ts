// Parámetros de la retención de datos (ADR-007).
export const RETENTION_DAYS = 30
export const FILE_GRACE_MS = 3_600_000
export const FILE_ALERT_ATTEMPTS = 5
export const ORPHAN_MIN_AGE_DAYS = 30
export const ORPHAN_REVIEW_DAYS = 7
export const NON_PRODUCTION_PREFIX = 'nonprod__'
export const RUN_BUDGET_MS = 45_000
export const RUN_LIMITS = { orders: 100, configurations: 100, files: 200, fileBatch: 100, orphans: 50 }
export const STRIPE_SESSION_LIMIT = 2_000
export const FILE_LISTING = { pageSize: 1_000, maxPages: 20 }
// La limpieza corre una vez al día, entre las 06:00 y las 06:59 UTC, y Vercel puede omitir alguna:
// con un día omitido pueden pasar casi 49 h.
export const RETENTION_STALE_MS = 50 * 3_600_000
