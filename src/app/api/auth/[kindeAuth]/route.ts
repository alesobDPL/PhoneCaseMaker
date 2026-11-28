import { handleAuth } from '@kinde-oss/kinde-auth-nextjs/server'
import type { NextRequest } from 'next/server'
import { isSafePostLoginRedirect } from '@/lib/auth/login-redirect'

export async function GET(request: NextRequest, context: { params: Promise<{ kindeAuth: string }> }): Promise<Response> {
  const { kindeAuth } = await context.params
  if (['login', 'register', 'create_org'].includes(kindeAuth)) {
    const redirects = request.nextUrl.searchParams.getAll('post_login_redirect_url')
    const siteUrl = process.env.NEXT_PUBLIC_SERVER_URL ?? ''
    if (redirects.some(value => !isSafePostLoginRedirect(value, siteUrl))) {
      return new Response(null, { status: 400 })
    }
  }

  if (kindeAuth !== 'kinde_callback') return handleAuth()(request, context)
  try {
    const response: Response = await handleAuth()(request, context)
    if (response.status < 500) return response
    console.error('Kinde callback failed with HTTP status', response.status)
  } catch (error) {
    console.error('Kinde callback failed', error)
  }
  return Response.json({ error: 'auth_failed' }, { status: 500 })
}
