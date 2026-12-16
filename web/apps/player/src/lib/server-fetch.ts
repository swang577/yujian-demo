import 'server-only';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { fail, parseRetryAfter, type ApiResult, type Guard } from './api-result';
import { ACCESS_COOKIE, backendUrl } from './cookies';
import { parseApiError } from './errors';

/**
 * Server-component reads. The access cookie is attached here; the browser never sees it.
 * 401 is reported as a failure so the page can send the user through /api/auth/renew.
 */
export async function serverGet<T>(path: string, guard?: Guard<T>, opts: { auth?: boolean; headers?: Record<string, string> } = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { accept: 'application/json', ...opts.headers };
  if (opts.auth !== false) {
    const token = (await cookies()).get(ACCESS_COOKIE)?.value;
    if (!token) return fail(401, 'UNAUTHORIZED');
    headers.authorization = `Bearer ${token}`;
  }
  try {
    const res = await fetch(`${backendUrl()}/v1/${path}`, { headers, cache: 'no-store' });
    const payload: unknown = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) {
      const error = parseApiError(payload);
      return { ok: false, status: res.status, error, retryAfter: parseRetryAfter(res.headers.get('retry-after')) };
    }
    if (guard && !guard(payload)) return fail(502, 'UNEXPECTED_SHAPE');
    return { ok: true, status: res.status, data: payload as T };
  } catch {
    return fail(502, 'UPSTREAM_UNAVAILABLE');
  }
}

export const cachedGet = cache(<T>(path: string, auth: boolean) => serverGet<T>(path, undefined, { auth }));
