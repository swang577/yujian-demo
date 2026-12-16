import { upstream } from '@/lib/admin-api';
import { isAllowedPath } from '@/lib/bff-path';
import { csrfMatches, expireCookie, readCookie } from '@/lib/cookie-util';
import { ACCESS_COOKIE } from '@/lib/cookies';
import { errorBody, errorResponse, jsonResponse } from '@/lib/route-util';

export const runtime = 'nodejs';

/**
 * Same-origin proxy for admin client components (A2 to A4). The bearer token comes from the httpOnly
 * cookie. Only admin-prefixed backend paths are reachable. No tenant header, no refresh (none exists).
 */
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;
/** Writes (refund, reindex, import) can outlast the 8 s read limit; giving up early hides the outcome. */
const WRITE_TIMEOUT_MS = 30_000;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

async function handle(request: Request, context: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const { path } = await context.params;
  if (!METHODS.has(request.method) || !isAllowedPath(path, request.method)) {
    return errorResponse(404, 'NOT_FOUND');
  }
  const mutating = request.method !== 'GET';
  if (mutating && !csrfMatches(request)) {
    return errorResponse(403, 'CSRF_MISMATCH');
  }
  const token = readCookie(request.headers.get('cookie'), ACCESS_COOKIE);
  if (!token) {
    return errorResponse(401, 'UNAUTHORIZED');
  }
  const search = new URL(request.url).search;
  const supplied = request.headers.get('idempotency-key');
  const result = await upstream(`/v1/${path.join('/')}${search}`, {
    method: request.method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    bearer: token,
    timeoutMs: mutating ? WRITE_TIMEOUT_MS : undefined,
    rawBody: mutating ? (await request.text()) || undefined : undefined,
    idempotencyKey: mutating ? (supplied && IDEMPOTENCY_KEY.test(supplied) ? supplied : crypto.randomUUID()) : undefined,
  });
  if (!result.ok) {
    if (result.pendingFen) {
      return jsonResponse({ ...errorBody(result.code), pendingFen: result.pendingFen }, result.status);
    }
    return errorResponse(result.status, result.code, result.status === 401 ? [expireCookie(ACCESS_COOKIE, '/')] : []);
  }
  // A null-body status (204, 205) throws if given any body, and an empty upstream body must stay empty.
  if (result.status === 204 || result.status === 205 || result.data === null) {
    return new Response(null, { status: result.status, headers: { 'cache-control': 'no-store' } });
  }
  return new Response(JSON.stringify(result.data), {
    status: result.status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
