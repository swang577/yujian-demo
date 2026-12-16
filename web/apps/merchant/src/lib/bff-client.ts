import { CSRF_COOKIE } from './cookies';

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly requestId?: string,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

function readCookie(name: string): string {
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : '';
}

/** The venue this tab was rendered for (set by the console layout); the proxy answers 409 if it changed. */
export function pageTenantHeader(): Record<string, string> {
  const id = document.querySelector?.('[data-ayd-tenant]')?.getAttribute('data-ayd-tenant');
  return id ? { 'x-ayd-tenant': id } : {};
}

/** Browser-side typed fetch. Components never call fetch directly; they go through here. */
export async function request<T>(
  method: Method,
  url: string,
  opts: { body?: unknown; idempotencyKey?: string; signal?: AbortSignal; headers?: Record<string, string> } = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json', ...(url.startsWith('/api/bff/') ? pageTenantHeader() : {}), ...opts.headers };
  if (method !== 'GET') {
    headers['content-type'] = 'application/json';
    headers['x-csrf-token'] = readCookie(CSRF_COOKIE);
    headers['idempotency-key'] = opts.idempotencyKey ?? crypto.randomUUID();
  }
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
      credentials: 'same-origin',
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiError('NETWORK', 0);
  }
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; category?: string; requestId?: string } }).error;
    if (err?.code === 'EVENT_NOT_EDITABLE' && err.category === 'times') {
      throw new ApiError('EVENT_TIMES_LOCKED', res.status, err.requestId);
    }
    throw new ApiError(err?.code ?? (res.status >= 500 ? 'INTERNAL_ERROR' : 'ERROR'), res.status, err?.requestId);
  }
  return data as T;
}

export function bff<T>(method: Method, path: string, opts?: Parameters<typeof request>[2]): Promise<T> {
  return request<T>(method, `/api/bff/${path}`, opts);
}
