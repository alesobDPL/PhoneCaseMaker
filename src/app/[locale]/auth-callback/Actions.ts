'use server'

import { ensureSessionUser } from '@/lib/auth/ensure-user'

export const getAuthStatus = async () => {
  const user = await ensureSessionUser()

  if (!user) {
    throw new Error('Invalid user data')
  }

  return { success: true }
}
