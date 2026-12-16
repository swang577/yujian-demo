import { CSRF_COOKIE, CSRF_HEADER } from './cookies';
import { fail, parseRetryAfter, type ApiResult, type Guard } from './api-result';
import { parseApiError } from './errors';

export function readCookie(name: string, source?: string): string {
  const jar = source ?? (typeof document === 'undefined' ? '' : document.cookie);
  for (const part of jar.split('; ')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq) === name) return decodeURIComponent(part.slice(eq + 1));
  }
  return '';
}

export type RequestOptions<T> = { idempotencyKey?: string; guard?: Guard<T>; signal?: AbortSignal };

/**
 * Browser to same-origin BFF. `path` is the backend path without `/v1/`.
 * Non-GET calls carry the CSRF double-submit header and the action's idempotency key.
 * Never auto-retries: non-idempotent creates must not be repeated blindly (gap G2).
 */
export async function apiRequest<T>(method: string, path: string, body?: unknown, opts: RequestOptions<T> = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const mutating = method !== 'GET';
  if (mutating) {
    headers['content-type'] = 'application/json';
    headers[CSRF_HEADER] = readCookie(CSRF_COOKIE);
    if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
  }
  try {
    const res = await fetch(`/api/bff/${path}`, {
      method,
      headers,
      body: mutating && body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      signal: opts.signal,
    });
    const payload: unknown = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) {
      const error = parseApiError(payload);
      if (res.status === 401 && typeof window !== 'undefined') {
        const here = window.location.pathname + window.location.search;
        window.location.assign(`/login?next=${encodeURIComponent(here)}`);
      }
      if (error.code === 'CONSENT_REQUIRED' && typeof window !== 'undefined') {
        window.location.assign('/me/privacy#required');
      }
      return { ok: false, status: res.status, error, retryAfter: parseRetryAfter(res.headers.get('retry-after')) };
    }
    if (opts.guard && !opts.guard(payload)) return fail(502, 'UNEXPECTED_SHAPE');
    return { ok: true, status: res.status, data: payload as T };
  } catch {
    return fail(0, 'NETWORK');
  }
}

/** Same-origin auth routes (login, logout, locale, active member). */
export async function routePost<T = { ok: true }>(path: string, body: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [CSRF_HEADER]: readCookie(CSRF_COOKIE) },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    const payload: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, status: res.status, error: parseApiError(payload), retryAfter: parseRetryAfter(res.headers.get('retry-after')) };
    }
    return { ok: true, status: res.status, data: payload as T };
  } catch {
    return fail(0, 'NETWORK');
  }
}
