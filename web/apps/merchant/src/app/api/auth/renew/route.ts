import { NextResponse, type NextRequest } from 'next/server';
import { REFRESH_COOKIE } from '@/lib/cookies';
import { applyRotation, refreshSession } from '@/lib/session-proxy';

/** Only a path on this origin. Browsers and `new URL` read "\\" as "/" and drop tabs and newlines. */
function safeNext(next: string, base: string): URL {
  const home = new URL('/', base);
  if (!next.startsWith('/') || /[\\\p{Cc}]/u.test(next)) return home;
  const url = new URL(next, base);
  return url.origin === home.origin && !url.pathname.startsWith('//') ? url : home;
}

/** Silent session renewal for page navigations: swap the refresh cookie for a new pair, then return. */
export async function GET(request: NextRequest) {
  const next = safeNext(request.nextUrl.searchParams.get('next') ?? '/', request.url);
  const toLogin = () => NextResponse.redirect(new URL('/login', request.url));
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  if (!refreshToken) return toLogin();
  const { rotated, rejected } = await refreshSession(refreshToken);
  if (!rotated) {
    const out = toLogin();
    if (rejected) out.cookies.delete(REFRESH_COOKIE);
    return out;
  }
  const out = NextResponse.redirect(next);
  applyRotation(out, rotated);
  return out;
}
