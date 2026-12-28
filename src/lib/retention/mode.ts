export type RetentionMode = 'dry-run' | 'delete'

// Solo el valor exacto en producción borra; cualquier otra cosa es simulación.
export function retentionMode(env: NodeJS.ProcessEnv): RetentionMode {
  return env.RETENTION_MODE === 'delete' && env.VERCEL_ENV === 'production' ? 'delete' : 'dry-run'
}

export function orphanMode(env: NodeJS.ProcessEnv): RetentionMode {
  return retentionMode(env) === 'delete' && env.RETENTION_ORPHANS === 'delete' ? 'delete' : 'dry-run'
}
