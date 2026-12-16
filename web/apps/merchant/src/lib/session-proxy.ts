import { serverBaseUrl } from '@aiyundong/api-client/server';
import { timingSafeEqual } from 'node:crypto';
import type { NextResponse } from 'next/server';
import { NextResponse as Res } from 'next/server';
import { ACCESS_COOKIE, REFRESH_COOKIE } from './cookies';
import { createSingleFlight } from './single-flight';

/** Shared by the BFF proxy and the small route handlers that talk to the backend as the signed-in user. */
export const REFRESH_MAX_AGE = 2_592_000;

export type Rotated = { accessToken: string; refreshToken: string; expiresIn: number };
export type CookieJar = { get(name: string): { value: string } | undefined };

export function sameToken(a: string | undefined, b: string | null): boolean {
  if (!a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function errorJson(status: number, code: string, message: string): NextResponse {
  return Res.json({ error: { code, message, requestId: crypto.randomUUID() } }, { status });
}

export type RefreshOutcome = { rotated: Rotated | null; rejected: boolean };

async function exchange(refreshToken: string): Promise<RefreshOutcome> {
  try {
    const res = await fetch(`${serverBaseUrl()}/v1/auth/token/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) return { rotated: null, rejected: res.status >= 400 && res.status < 500 && res.status !== 429 };
    const data = (await res.json()) as { accessToken?: string; refreshToken?: string; expiresIn?: number };
    if (!data.accessToken || !data.refreshToken) return { rotated: null, rejected: false };
    return { rotated: { accessToken: data.accessToken, refreshToken: data.refreshToken, expiresIn: data.expiresIn ?? 900 }, rejected: false };
  } catch {
    return { rotated: null, rejected: false };
  }
}

// on globalThis so every route bundle in this process shares one map
const shared = globalThis as { __aydRefreshFlight?: ReturnType<typeof createSingleFlight<RefreshOutcome>> };
const flight = (shared.__aydRefreshFlight ??= createSingleFlight<RefreshOutcome>({ keep: (o) => o.rotated !== null || o.rejected }));

/** Refresh tokens are single use: every caller holding the same one shares one backend call. */
export function refreshSession(refreshToken: string): Promise<RefreshOutcome> {
  return flight.run(refreshToken, () => exchange(refreshToken));
}

export type Session = {
  /** The current access token; empty when there is none. */
  readonly token: string;
  /** Renew at most once per request. True when `token` is now a new one. */
  renew(): Promise<boolean>;
  /** Call the backend; on 401 renew and retry once. */
  call(fn: (token: string) => Promise<Response>): Promise<Response>;
};

/**
 * Run a route handler as the signed-in user. Renews first when the access cookie has expired, and puts
 * a rotated pair on whatever response comes out (errors included): the old refresh token is spent.
 */
export async function withSession(jar: CookieJar, handler: (session: Session) => Promise<NextResponse>): Promise<NextResponse> {
  let token = jar.get(ACCESS_COOKIE)?.value ?? '';
  let rotated: Rotated | null = null;
  let tried: RefreshOutcome | null = null;
  const session: Session = {
    get token() {
      return token;
    },
    async renew() {
      const refreshToken = jar.get(REFRESH_COOKIE)?.value;
      if (tried || !refreshToken) return false;
      tried = await refreshSession(refreshToken);
      if (!tried.rotated) return false;
      rotated = tried.rotated;
      token = rotated.accessToken;
      return true;
    },
    async call(fn) {
      let res = await fn(token);
      if (res.status === 401 && (await session.renew())) res = await fn(token);
      return res;
    },
  };
  const unavailable = () => errorJson(502, 'UPSTREAM_UNAVAILABLE', 'Backend unavailable');
  let response: NextResponse;
  try {
    if (token || (await session.renew())) response = await handler(session);
    else if (jar.get(REFRESH_COOKIE)?.value && !(tried as RefreshOutcome | null)?.rejected) response = unavailable();
    else response = errorJson(401, 'NO_SESSION', 'No session');
  } catch {
    response = unavailable();
  }
  applyRotation(response, rotated);
  return response;
}

export function applyRotation(res: NextResponse, rotated: Rotated | null): void {
  if (!rotated) return;
  const secure = process.env.APP_ENV !== 'local';
  res.cookies.set(ACCESS_COOKIE, rotated.accessToken, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: rotated.expiresIn });
  res.cookies.set(REFRESH_COOKIE, rotated.refreshToken, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: REFRESH_MAX_AGE });
}

export function setTenantCookie(res: NextResponse, tenantId: string, name: string): void {
  res.cookies.set(name, tenantId, {
    httpOnly: true,
    secure: process.env.APP_ENV !== 'local',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
}
