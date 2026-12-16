import { CSRF_COOKIE, CSRF_HEADER } from './cookies';

export function readBrowserCookie(name: string): string {
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : '';
}

export type AuthResult<T> = { ok: true; data: T } | { ok: false; code: string; status: number; pendingFen?: number };

/** Same-origin call to this app's own `/api/auth/*` routes (not the backend). */
export async function postAuth<T = Record<string, unknown>>(path: string, body: unknown = {}): Promise<AuthResult<T>> {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [CSRF_HEADER]: readBrowserCookie(CSRF_COOKIE) },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    const data: unknown = await response.json().catch(() => null);
    if (response.ok) {
      return { ok: true, data: data as T };
    }
    const code =
      typeof data === 'object' && data !== null && typeof (data as { error?: { code?: unknown } }).error?.code === 'string'
        ? ((data as { error: { code: string } }).error.code)
        : 'UPSTREAM_UNAVAILABLE';
    return { ok: false, code, status: response.status };
  } catch {
    return { ok: false, code: 'UPSTREAM_UNAVAILABLE', status: 0 };
  }
}

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type ApiRequest = { method: Method; path: string; body?: unknown };

/** Same-origin call to this app (`/api/bff/*` or a dedicated route). Writes carry CSRF and the caller's idempotency key. */
export async function callApi<T = unknown>(request: ApiRequest, idempotencyKey?: string): Promise<AuthResult<T>> {
  const write = request.method !== 'GET';
  try {
    const response = await fetch(request.path, {
      method: request.method,
      headers: write
        ? {
            'content-type': 'application/json',
            [CSRF_HEADER]: readBrowserCookie(CSRF_COOKIE),
            ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
          }
        : {},
      body: write && request.body !== undefined ? JSON.stringify(request.body) : undefined,
      credentials: 'same-origin',
    });
    const data: unknown = await response.json().catch(() => null);
    if (response.ok) return { ok: true, data: data as T };
    const code = (data as { error?: { code?: unknown } } | null)?.error?.code;
    const pendingFen = (data as { pendingFen?: number } | null)?.pendingFen;
    if (code === 'REFUND_IN_PROGRESS' && response.status === 409 && pendingFen && Number.isSafeInteger(pendingFen) && pendingFen > 0) {
      return { ok: false, code, status: 409, pendingFen };
    }
    return { ok: false, code: typeof code === 'string' ? code : 'UPSTREAM_UNAVAILABLE', status: response.status };
  } catch {
    return { ok: false, code: 'UPSTREAM_UNAVAILABLE', status: 0 };
  }
}
