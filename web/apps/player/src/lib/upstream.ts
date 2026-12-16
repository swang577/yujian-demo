import 'server-only';
import type { NextRequest, NextResponse } from 'next/server';
import { clientIpHeaders } from './client-ip';
import { ACCESS_COOKIE, REFRESH_COOKIE, backendUrl } from './cookies';
import { refreshSession, setSessionCookies, type Tokens } from './session';

export type AuthedCall = (path: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }) => Promise<Response>;

/**
 * For the few routes that stream bytes and so cannot use the JSON proxy (media, data export).
 * Attaches the bearer from the httpOnly cookie and refreshes once, like the proxy does.
 */
export function authedBackend(request: NextRequest) {
  let token = request.cookies.get(ACCESS_COOKIE)?.value ?? '';
  const refresh = request.cookies.get(REFRESH_COOKIE)?.value;
  let rotated: Tokens | null = null;
  let unavailable = false;
  const ipHeaders = clientIpHeaders(request.headers);

  async function renew(): Promise<boolean> {
    if (rotated || !refresh) return false;
    const result = await refreshSession(refresh, ipHeaders);
    unavailable = result.status === 'unavailable';
    if (result.status !== 'ok') return false;
    rotated = result.tokens;
    token = rotated.accessToken;
    return true;
  }
  const failure = (status: number, code: string) => new Response(JSON.stringify({ error: { code } }), { status });

  const call: AuthedCall = async (path, init = {}) => {
    if (!token && !(await renew())) return unavailable ? failure(502, 'UPSTREAM_UNAVAILABLE') : failure(401, 'UNAUTHORIZED');
    const send = () =>
      fetch(`${backendUrl()}/v1/${path}`, {
        method: init.method ?? 'GET',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${token}`,
          ...ipHeaders,
          ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...init.headers,
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        cache: 'no-store',
      });
    const res = await send();
    if (res.status !== 401) return res;
    if (await renew()) return send();
    return unavailable ? failure(502, 'UPSTREAM_UNAVAILABLE') : res;
  };

  /** Carries rotated session cookies onto whatever the route answers with. */
  const finish = <T extends NextResponse>(response: T): T => {
    if (rotated) setSessionCookies(response, rotated);
    return response;
  };

  return { call, finish };
}
