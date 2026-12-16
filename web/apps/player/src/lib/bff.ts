import { NextResponse, type NextRequest } from 'next/server';
import { matchAllowList, queryIsAllowed } from './allow-list';
import { ACCESS_COOKIE, CSRF_COOKIE, CSRF_HEADER, REFRESH_COOKIE, backendUrl } from './cookies';
import { clientIpHeaders } from './client-ip';
import { sameToken } from './csrf';
import { envelope } from './errors';
import { rewriteInvite } from './invite-proxy';
import { readCapped } from './read-capped';
import { clearSessionCookies, refreshSession, setSessionCookies, type Tokens } from './session';
import { isUuid, newKey } from './uuid';

export const MAX_BODY_BYTES = 65_536;

export function errorResponse(status: number, code: string, headers?: Record<string, string>) {
  return NextResponse.json(envelope(code), { status, headers });
}

type Ctx = { params: Promise<{ path: string[] }> };

/**
 * Same-origin proxy. The browser never sees a token: this adds the bearer from the httpOnly cookie,
 * enforces CSRF double-submit and the allow-list, forwards an idempotency key, and refreshes once
 * (single-flight) on 401.
 */
export async function handleBff(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const { path } = await params;
  const method = request.method.toUpperCase();

  if (/%2e|%2f|%5c|%00|\\/i.test(request.nextUrl.pathname)) return errorResponse(404, 'NOT_FOUND');
  const match = matchAllowList(method, path);
  if (match === 'not_found') return errorResponse(404, 'NOT_FOUND');
  if (match === 'method_not_allowed') return errorResponse(405, 'METHOD_NOT_ALLOWED');
  if (!queryIsAllowed(request.nextUrl.searchParams)) return errorResponse(400, 'VALIDATION_FAILED');

  const mutating = method !== 'GET';
  if (mutating && !sameToken(request.cookies.get(CSRF_COOKIE)?.value, request.headers.get(CSRF_HEADER))) {
    return errorResponse(403, 'CSRF_MISMATCH');
  }

  const refreshCookie = request.cookies.get(REFRESH_COOKIE)?.value;
  let token = request.cookies.get(ACCESS_COOKIE)?.value ?? '';

  let body: string | undefined;
  if (mutating) {
    // Signed-out writes are refused before their body is read.
    if (!token && !refreshCookie) return errorResponse(401, 'UNAUTHORIZED');
    const bytes = await readCapped(request, MAX_BODY_BYTES);
    if (!bytes) return errorResponse(413, 'PAYLOAD_TOO_LARGE');
    body = bytes.toString('utf8');
    if (body) {
      try {
        JSON.parse(body);
      } catch {
        return errorResponse(400, 'VALIDATION_FAILED');
      }
    }
  }

  if (body && /\/payments$/.test(path.join('/')) && process.env.APP_ENV !== 'local' && asksForMockPayment(body)) {
    return errorResponse(403, 'PAYMENTS_LIVE_DISABLED');
  }

  const supplied = request.headers.get('idempotency-key');
  const idempotencyKey = isUuid(supplied) ? supplied : newKey();
  let upstreamPath = path.join('/');
  let upstreamMethod = method;
  const invite = rewriteInvite(upstreamPath, body);
  if (invite === 'invalid') return errorResponse(410, 'INVITE_INVALID');
  if (invite) ({ path: upstreamPath, method: upstreamMethod, body } = invite);
  const sendBody = upstreamMethod !== 'GET';
  const url = `${backendUrl()}/v1/${upstreamPath}${request.nextUrl.search}`;

  const ipHeaders = clientIpHeaders(request.headers);
  const call = (token: string) =>
    fetch(url, {
      method: upstreamMethod,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        ...ipHeaders,
        ...(sendBody ? { 'content-type': 'application/json', 'idempotency-key': idempotencyKey } : {}),
      },
      body: sendBody && body ? body : undefined,
      cache: 'no-store',
    });

  let rotated: Tokens | null = null;

  /** Null when `rotated` now holds new tokens; otherwise what to answer. */
  const renew = async (refresh: string): Promise<NextResponse | null> => {
    const result = await refreshSession(refresh, ipHeaders);
    if (result.status === 'signed_out') return signedOut();
    if (result.status === 'unavailable') return errorResponse(502, 'UPSTREAM_UNAVAILABLE');
    rotated = result.tokens;
    token = rotated.accessToken;
    return null;
  };
  // Rotated tokens must reach the browser even when the call after the refresh fails.
  const withSession = (response: NextResponse) => {
    if (rotated) setSessionCookies(response, rotated);
    return response;
  };

  try {
    if (!token) {
      if (!refreshCookie) return errorResponse(401, 'UNAUTHORIZED');
      const failed = await renew(refreshCookie);
      if (failed) return failed;
    }
    let upstream = await call(token);
    if (upstream.status === 401 && !rotated && refreshCookie) {
      const failed = await renew(refreshCookie);
      if (failed) return failed;
      upstream = await call(token);
    }
    return withSession(await relay(upstream));
  } catch {
    return withSession(errorResponse(502, 'UPSTREAM_UNAVAILABLE'));
  }
}

/** The mock channel confirms a payment without money, so only a local environment may ask for it. */
function asksForMockPayment(body: string): boolean {
  const parsed = JSON.parse(body) as { provider?: unknown } | null;
  return String(parsed?.provider ?? '').trim().toLowerCase() === 'mock';
}

function signedOut(): NextResponse {
  const response = errorResponse(401, 'UNAUTHORIZED');
  clearSessionCookies(response);
  return response;
}

async function relay(upstream: Response): Promise<NextResponse> {
  const retryAfter = upstream.headers.get('retry-after');
  const extra: Record<string, string> = retryAfter ? { 'retry-after': retryAfter } : {};
  if (upstream.status === 204 || upstream.status === 205) {
    return new NextResponse(null, { status: upstream.status, headers: extra });
  }
  const type = upstream.headers.get('content-type') ?? '';
  const text = await upstream.text();
  if (!type.includes('json')) {
    // Never relay HTML or stack traces from a failing upstream.
    return errorResponse(upstream.ok ? 502 : upstream.status >= 500 ? 502 : upstream.status, upstream.ok ? 'UNEXPECTED_SHAPE' : upstream.status >= 500 ? 'UPSTREAM_UNAVAILABLE' : 'GENERIC', extra);
  }
  return new NextResponse(text, { status: upstream.status, headers: { 'content-type': 'application/json', ...extra } });
}
