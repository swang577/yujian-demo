import { contentSecurityPolicy, securityHeaders } from '@aiyundong/config/security-headers';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { ipDecision } from '@/lib/allowlist';
import { ACCESS_COOKIE, CSRF_COOKIE, CSRF_REQUEST_HEADER, CURRENT_PATH_HEADER } from '@/lib/cookies';
import { safeNext } from '@/lib/safe-next';
import { inspectAccessToken } from '@/lib/token';

export const runtime = 'nodejs';

const PUBLIC_PATHS = new Set([
  '/login',
  '/api/health',
  '/api/auth/request-code',
  '/api/auth/verify',
  '/api/auth/totp',
  '/api/auth/restart',
  '/api/auth/logout',
  '/api/demo-login',
]);

function redirectTo(request: NextRequest, pathname: string, search = ''): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = search;
  return NextResponse.redirect(url);
}

/** `/login?next=<path+search>[&reason=expired]`; `next` is only attached when it is a safe relative path. */
function loginRedirect(request: NextRequest, expired: boolean): NextResponse {
  const { pathname, search } = request.nextUrl;
  const target = safeNext(`${pathname}${search}`);
  const next = target === '/' && pathname !== '/' ? null : target;
  const params = new URLSearchParams();
  if (next !== null) {
    params.set('next', next);
  }
  if (expired) {
    params.set('reason', 'expired');
  }
  const query = params.toString();
  return redirectTo(request, '/login', query ? `?${query}` : '');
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
  // Always overwritten, so a client cannot choose it.
  headers.set(CURRENT_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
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

function denied(nonce: string): NextResponse {
  return applySecurity(
    NextResponse.json(
      {
        error: {
          code: 'IP_NOT_ALLOWED',
          message: 'This client is not allowed',
          requestId: crypto.randomUUID(),
        },
      },
      { status: 403 },
    ),
    nonce,
  );
}

export function middleware(request: NextRequest) {
  const nonce = crypto.randomUUID();
  const { pathname } = request.nextUrl;
  if (pathname !== '/api/health' && ipDecision(request.headers) === 'deny') {
    return denied(nonce);
  }
  if (pathname === '/api/health') {
    return continueWithCsrf(request, nonce);
  }
  const cookie = request.cookies.get(ACCESS_COOKIE)?.value;
  const token = inspectAccessToken(cookie, Math.floor(Date.now() / 1000));
  const authed = token.state === 'valid';
  // A cookie that is present but no longer good: treat as signed out and remove it.
  const stale = cookie !== undefined && !authed;
  const isApi = pathname.startsWith('/api/');

  if (!authed && !PUBLIC_PATHS.has(pathname)) {
    if (isApi) {
      const unauthorised = applySecurity(
        NextResponse.json(
          { error: { code: 'UNAUTHORIZED', message: 'Sign-in required', requestId: crypto.randomUUID() } },
          { status: 401, headers: { 'cache-control': 'no-store' } },
        ),
        nonce,
      );
      if (stale) {
        unauthorised.cookies.delete(ACCESS_COOKIE);
      }
      return unauthorised;
    }
    const redirect = loginRedirect(request, stale && token.state === 'expired');
    if (stale) {
      redirect.cookies.delete(ACCESS_COOKIE);
    }
    return applySecurity(redirect, nonce);
  }
  // `?reason=` means a page or call found the session unusable although the cookie still looks valid
  // (revoked, wrong realm): let the login page through, otherwise / and /login would redirect forever.
  // The cookie is NOT deleted: any cross-site link can open this URL, and that must not sign anyone out.
  // A rejected cookie is replaced by the next sign-in (and the BFF expires it on an upstream 401).
  const sessionRejected = pathname === '/login' && request.nextUrl.searchParams.has('reason');
  if (authed && pathname === '/login' && !sessionRejected) {
    return applySecurity(redirectTo(request, '/'), nonce);
  }
  const response = continueWithCsrf(request, nonce);
  if (stale) {
    response.cookies.delete(ACCESS_COOKIE);
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
