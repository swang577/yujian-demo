import type { NextResponse } from 'next/server';
import {
  ACCESS_COOKIE,
  ACCESS_FALLBACK_MAX_AGE,
  CSRF_COOKIE,
  REFRESH_COOKIE,
  REFRESH_MAX_AGE,
  backendUrl,
  sessionCookieOptions,
} from './cookies';
import { createSingleFlight } from './single-flight';

export type Tokens = { accessToken: string; refreshToken: string; expiresIn: number };

/** `signed_out`: the backend refused the token. `unavailable`: no answer either way; keep the cookies. */
export type RefreshResult = { status: 'ok'; tokens: Tokens } | { status: 'signed_out' } | { status: 'unavailable' };

/** One backend refresh per refresh token, shared by every concurrent caller in this process. */
const refreshFlight = createSingleFlight<RefreshResult>(10_000, undefined, (result) => result.status !== 'unavailable');

async function callRefresh(refreshToken: string, ipHeaders: Record<string, string>): Promise<RefreshResult> {
  try {
    const res = await fetch(`${backendUrl()}/v1/auth/token/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...ipHeaders },
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
    });
    // Only 400 (garbage token) and 401 (reuse / expired) mean "signed out" (gap G15).
    if (res.status === 400 || res.status === 401) return { status: 'signed_out' };
    if (!res.ok) return { status: 'unavailable' };
    const data = (await res.json()) as Partial<Tokens>;
    if (typeof data.accessToken !== 'string' || typeof data.refreshToken !== 'string') return { status: 'unavailable' };
    return {
      status: 'ok',
      tokens: {
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresIn: typeof data.expiresIn === 'number' ? data.expiresIn : ACCESS_FALLBACK_MAX_AGE,
      },
    };
  } catch {
    return { status: 'unavailable' };
  }
}

export function refreshSession(refreshToken: string, ipHeaders: Record<string, string> = {}): Promise<RefreshResult> {
  return refreshFlight.run(refreshToken, () => callRefresh(refreshToken, ipHeaders));
}

export function resetRefreshFlightForTests(): void {
  refreshFlight.clear();
}

export function setSessionCookies(response: NextResponse, tokens: Tokens): void {
  response.cookies.set(ACCESS_COOKIE, tokens.accessToken, sessionCookieOptions(tokens.expiresIn));
  response.cookies.set(REFRESH_COOKIE, tokens.refreshToken, sessionCookieOptions(REFRESH_MAX_AGE));
}

export function clearSessionCookies(response: NextResponse, includeCsrf = false): void {
  response.cookies.set(ACCESS_COOKIE, '', { ...sessionCookieOptions(0), maxAge: 0 });
  response.cookies.set(REFRESH_COOKIE, '', { ...sessionCookieOptions(0), maxAge: 0 });
  if (includeCsrf) {
    response.cookies.set(CSRF_COOKIE, '', { httpOnly: false, sameSite: 'lax', path: '/', maxAge: 0 });
  }
}
