import { contentSecurityPolicy, securityHeaders } from '@aiyundong/config/security-headers';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { safeNext } from '@/lib/safe-next';
import { ACCESS_COOKIE, CSRF_COOKIE, CSRF_MAX_AGE, CSRF_REQUEST_HEADER, REFRESH_COOKIE, RENEW_WAIT_COOKIE, readableCookieOptions } from '@/lib/cookies';

const PROTECTED_PREFIXES = ['/me', '/family', '/court', '/venue', '/order', '/done', '/orders', '/bookings', '/stringing', '/mall/cart', '/mall/orders', '/meet/new'];

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function applySecurity(response: NextResponse, nonce: string): NextResponse {
  const production = process.env.NODE_ENV === 'production';
  for (const header of securityHeaders({ nonce, dev: !production, hsts: production && process.env.APP_ENV !== 'local' })) {
    response.headers.set(header.key, header.value);
  }
  return response;
}

function continueWithCsrf(request: NextRequest, nonce: string): NextResponse {
  const existing = request.cookies.get(CSRF_COOKIE)?.value;
  const token = existing ?? crypto.randomUUID();
  const headers = new Headers(request.headers);
  headers.set(CSRF_REQUEST_HEADER, token);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', contentSecurityPolicy({ nonce, dev: process.env.NODE_ENV !== 'production' }));
  const response = NextResponse.next({ request: { headers } });
  if (!existing) response.cookies.set(CSRF_COOKIE, token, readableCookieOptions(CSRF_MAX_AGE));
  return applySecurity(response, nonce);
}

/** Install files: the same for everyone, so no sign-in redirect and no cookie. */
const APP_FILES = ['/sw.js', '/manifest.webmanifest', '/offline.html'];

export function middleware(request: NextRequest) {
  const nonce = crypto.randomUUID();
  const { pathname, search } = request.nextUrl;
  if (APP_FILES.includes(pathname)) return applySecurity(NextResponse.next(), nonce);
  const authed = Boolean(request.cookies.get(ACCESS_COOKIE)?.value);
  const hasRefresh = Boolean(request.cookies.get(REFRESH_COOKIE)?.value);

  // /api/* never redirects: it answers with JSON envelopes itself.
  if (pathname.startsWith('/api/')) return continueWithCsrf(request, nonce);

  const redirectWith = (path: string, query: string) => {
    const url = request.nextUrl.clone();
    url.pathname = path;
    url.search = query;
    return applySecurity(NextResponse.redirect(url), nonce);
  };
  const here = `?next=${encodeURIComponent(pathname + search)}`;

  if (isProtectedPath(pathname) && !authed) return redirectWith(hasRefresh ? '/api/auth/renew' : '/login', here);

  // The access cookie lasts minutes and the refresh cookie days, so every page navigation renews.
  const navigation = request.method === 'GET' || request.method === 'HEAD';
  if (!authed && hasRefresh && navigation && !request.cookies.get(RENEW_WAIT_COOKIE)?.value) {
    if (pathname !== '/login') return redirectWith('/api/auth/renew', `${here}&public=1`);
    const target = safeNext(request.nextUrl.searchParams.get('next'));
    return redirectWith('/api/auth/renew', `?next=${encodeURIComponent(target)}&from=login`);
  }

  if (authed && pathname === '/login') {
    const url = request.nextUrl.clone();
    const next = request.nextUrl.searchParams.get('next');
    const target = safeNext(next);
    const parsed = new URL(target, request.url);
    url.pathname = parsed.pathname;
    url.search = parsed.search;
    return applySecurity(NextResponse.redirect(url), nonce);
  }

  return continueWithCsrf(request, nonce);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
