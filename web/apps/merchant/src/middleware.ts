import { contentSecurityPolicy, securityHeaders } from '@aiyundong/config/security-headers';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { ACCESS_COOKIE, CSRF_COOKIE, CSRF_REQUEST_HEADER, REFRESH_COOKIE } from '@/lib/cookies';

const PUBLIC_PATHS = new Set([
  '/login',
  '/api/health',
  '/api/auth/request-code',
  '/api/auth/verify',
  '/api/auth/logout',
  '/api/auth/renew',
  '/api/demo-login',
]);

function redirectTo(request: NextRequest, pathname: string): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = '';
  return NextResponse.redirect(url);
}

function applySecurity(response: NextResponse, nonce: string): NextResponse {
  const dev = process.env.NODE_ENV !== 'production';
  const headers = securityHeaders({
    nonce,
    dev,
    hsts: process.env.NODE_ENV === 'production',
  });
  for (const header of headers) {
    response.headers.set(header.key, header.value);
  }
  return response;
}

function continueWithCsrf(request: NextRequest, nonce: string): NextResponse {
  const headers = new Headers(request.headers);
  const existing = request.cookies.get(CSRF_COOKIE)?.value;
  const token = existing ?? crypto.randomUUID();
  headers.set(CSRF_REQUEST_HEADER, token);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', contentSecurityPolicy({ nonce, dev: process.env.NODE_ENV !== 'production' }));
  const response = NextResponse.next({ request: { headers } });
  if (!existing) {
    response.cookies.set(CSRF_COOKIE, token, {
      httpOnly: false,
      secure: process.env.APP_ENV !== 'local',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 12,
    });
  }
  return applySecurity(response, nonce);
}

export function middleware(request: NextRequest) {
  const nonce = crypto.randomUUID();
  const { pathname } = request.nextUrl;
  if (pathname === '/api/health') {
    return continueWithCsrf(request, nonce);
  }
  const authed = Boolean(request.cookies.get(ACCESS_COOKIE)?.value);
  if (!authed && request.cookies.get(REFRESH_COOKIE)?.value && !PUBLIC_PATHS.has(pathname) && !pathname.startsWith('/api/')) {
    const url = request.nextUrl.clone();
    url.pathname = '/api/auth/renew';
    url.search = `?next=${encodeURIComponent(pathname + request.nextUrl.search)}`;
    return applySecurity(NextResponse.redirect(url), nonce);
  }
  // API routes answer for themselves: they renew from the refresh cookie, or reply 401 (never a login redirect).
  if (pathname.startsWith('/api/')) return continueWithCsrf(request, nonce);
  // /join/<id> renders for signed-out visitors ("sign in first"); a refresh cookie still goes through renewal above.
  if (!authed && !PUBLIC_PATHS.has(pathname) && !pathname.startsWith('/join/')) {
    return applySecurity(redirectTo(request, '/login'), nonce);
  }
  if (authed && pathname === '/login') {
    return applySecurity(redirectTo(request, '/'), nonce);
  }
  return continueWithCsrf(request, nonce);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
