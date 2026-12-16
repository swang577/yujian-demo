import { NextResponse, type NextRequest } from 'next/server';
import { clientIpHeaders } from '@/lib/client-ip';
import { LOCALE_COOKIE, REFRESH_COOKIE, RENEW_WAIT_COOKIE, RENEW_WAIT_MAX_AGE, sessionCookieOptions } from '@/lib/cookies';
import { safeNext } from '@/lib/safe-next';
import { clearSessionCookies, refreshSession, setSessionCookies } from '@/lib/session';

export const runtime = 'nodejs';

/**
 * Relative on purpose: `request.url` carries the server's bind address (0.0.0.0), not the host the
 * visitor used, so an absolute redirect would leave their origin and lose the cookies.
 */
function redirectTo(location: string): NextResponse {
  return new NextResponse(null, { status: 307, headers: { location, 'cache-control': 'no-store' } });
}

/**
 * Silent renewal for page navigations: one single-flight refresh, then back to the requested page.
 * `public=1` (set by the middleware) marks a page that can be shown signed out; `from=login` marks a
 * visit to the login page.
 */
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const next = safeNext(query.get('next'));
  const isPublic = query.get('public') === '1';
  const login = next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`;
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  if (!refreshToken) return redirectTo(login);
  const result = await refreshSession(refreshToken, clientIpHeaders(request.headers));
  if (result.status === 'ok') {
    const out = redirectTo(next);
    setSessionCookies(out, result.tokens);
    return out;
  }
  if (result.status === 'signed_out') {
    const out = redirectTo(isPublic ? next : login);
    clearSessionCookies(out);
    return out;
  }
  // The backend could not answer. The session may well be valid, so the cookies stay.
  const fromLogin = query.get('from') === 'login';
  if (!isPublic && !fromLogin) return tryAgain(request, next);
  const out = redirectTo(isPublic ? next : login);
  out.cookies.set(RENEW_WAIT_COOKIE, '1', sessionCookieOptions(RENEW_WAIT_MAX_AGE));
  return out;
}

function tryAgain(request: NextRequest, next: string): NextResponse {
  const en = request.cookies.get(LOCALE_COOKIE)?.value === 'en';
  const [title, body, retry] = en
    ? ['Try again', 'We could not reach the service. You are still signed in.', 'Retry']
    : ['请稍后再试', '暂时连不上服务，你的登录状态没有丢失。', '重试'];
  // `next` is percent-encoded into the query, so nothing from the request reaches the markup unescaped.
  const href = `/api/auth/renew?next=${encodeURIComponent(next)}`;
  return new NextResponse(
    `<!doctype html><html lang="${en ? 'en' : 'zh-CN'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><h1>${title}</h1><p>${body}</p><p><a href="${href}">${retry}</a></p></html>`,
    { status: 502, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '5' } },
  );
}
