import createMiddleware from 'next-intl/middleware'
import type { NextRequest } from 'next/server'
import { routing } from './i18n/routing'
import { isValidOwnerToken, newOwnerToken, OWNER_COOKIE, ownerCookieOptions } from './lib/configurations/owner-cookie'

const localize = createMiddleware(routing)

export default function middleware(request: NextRequest) {
  const response = localize(request)
  if (/^\/(?:(?:es|en)\/)?configure(?:\/|$)/.test(request.nextUrl.pathname)
    && !isValidOwnerToken(request.cookies.get(OWNER_COOKIE)?.value)) {
    response.cookies.set(OWNER_COOKIE, newOwnerToken(), ownerCookieOptions())
  }
  return response
}

export const config = {
  matcher: '/((?!api|_next|_vercel|.*\\..*).*)',
}
