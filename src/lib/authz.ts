export type AuthzEnv = { adminUserId?: string; adminEmail?: string; demoMode: boolean }

export type DashboardUser = { id: string; email?: string | null; email_verified?: boolean }
const serverProcess = process as NodeJS.Process & { warnedAdminEmailFallback?: boolean }

export function getAuthzEnv(): AuthzEnv {
  const adminUserId = process.env.ADMIN_USER_ID?.trim() || undefined
  const adminEmail = process.env.ADMIN_EMAIL
  if (process.env.NODE_ENV === 'production' && !adminUserId && adminEmail && !serverProcess.warnedAdminEmailFallback) {
    serverProcess.warnedAdminEmailFallback = true
    console.warn('ADMIN_USER_ID is missing. Administrator access uses ADMIN_EMAIL with a verified email.')
  }
  return {
    adminUserId,
    adminEmail,
    demoMode: process.env.DEMO_MODE === 'true',
  }
}

export function isAdmin(user: DashboardUser | null, env: AuthzEnv): boolean {
  if (env.adminUserId !== undefined) return user?.id === env.adminUserId
  return Boolean(env.adminEmail && user?.email_verified === true &&
    user.email?.toLowerCase() === env.adminEmail.toLowerCase())
}

export function canViewDashboard(user: DashboardUser | null, env: AuthzEnv): boolean {
  return user !== null && (isAdmin(user, env) || env.demoMode)
}

export function canUpdateOrder(
  user: DashboardUser | null,
  order: { userId: string; isSample: boolean; isPaid: boolean },
  env: AuthzEnv,
): boolean {
  return isAdmin(user, env) && !order.isSample && order.isPaid
}
