/**
 * The ONLY file that calls `fetch` against the backend (brief A1, rule-conflict note).
 * WP0 will replace the body with the typed `packages/api-client` once `/v1/admin/**` is synced.
 * Never log request or response bodies here.
 */
import { isIP } from 'node:net';
import { headers as incomingHeaders } from 'next/headers';
import { clientAddress } from './allowlist';

const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const FORWARDED_STATUSES = new Set([400, 401, 403, 404, 409, 422, 429]);
const TIMEOUT_MS = 8000;

export function backendUrl(): string {
  return (process.env.BACKEND_URL || 'http://localhost:8080').replace(/\/$/, '');
}

export type UpstreamFailure = { ok: false; status: number; code: string; pendingFen?: number };
export type UpstreamResult<T = unknown> = { ok: true; status: number; data: T } | UpstreamFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Extracts a well-formed error code from the backend envelope, else null. */
export function parseErrorCode(body: unknown): string | null {
  if (!isRecord(body) || !isRecord(body.error)) {
    return null;
  }
  const code = body.error.code;
  return typeof code === 'string' && ERROR_CODE.test(code) ? code : null;
}

export type UpstreamInit = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Admin access token (never a challenge token). */
  bearer?: string;
  idempotencyKey?: string;
  rawBody?: string;
  timeoutMs?: number;
};

/**
 * One backend call. Failures are collapsed to `{status, code}`: a well-formed 4xx envelope keeps its code,
 * anything else (5xx, network error, timeout, malformed body) becomes 502 UPSTREAM_UNAVAILABLE.
 */
/**
 * The backend applies its own admin IP allowlist, so it must be told the browser's address, not this
 * server's. Only the header our reverse proxy sets is read, and only a valid IP is passed on.
 */
async function forwardedClientIp(): Promise<string | null> {
  const headerName = process.env.CLIENT_IP_HEADER?.trim() || 'x-real-ip';
  try {
    const ip = clientAddress(headerName, (await incomingHeaders()).get(headerName) ?? '');
    return isIP(ip) === 0 ? null : ip;
  } catch {
    return null; // outside a request (build time, unit tests)
  }
}

export async function upstream<T = unknown>(path: string, init: UpstreamInit = {}): Promise<UpstreamResult<T>> {
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = { accept: 'application/json' };
  let body: string | undefined;
  if (init.rawBody !== undefined) {
    body = init.rawBody;
  } else if (init.body !== undefined) {
    body = JSON.stringify(init.body);
  }
  if (body !== undefined && method !== 'GET') {
    headers['content-type'] = 'application/json';
  }
  if (init.bearer) {
    headers.authorization = `Bearer ${init.bearer}`;
  }
  if (method !== 'GET' && init.idempotencyKey) {
    headers['idempotency-key'] = init.idempotencyKey;
  }
  const clientIp = await forwardedClientIp();
  if (clientIp) {
    headers[process.env.ADMIN_CLIENT_IP_HEADER?.trim().toLowerCase() || 'x-real-ip'] = clientIp;
  }
  try {
    const response = await fetch(`${backendUrl()}${path}`, {
      method,
      headers,
      body: method === 'GET' ? undefined : body,
      cache: 'no-store',
      signal: AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS),
    });
    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }
    if (response.ok) {
      return { ok: true, status: response.status, data: parsed as T };
    }
    const code = parseErrorCode(parsed);
    if (code && FORWARDED_STATUSES.has(response.status)) {
      if (code === 'REFUND_IN_PROGRESS' && response.status === 409 && isRecord(parsed) && isRecord(parsed.error)) {
        const amount = parsed.error.category;
        if (typeof amount === 'string' && /^[1-9]\d{0,14}$/.test(amount)) {
          return { ok: false, status: 409, code, pendingFen: Number(amount) };
        }
      }
      return { ok: false, status: response.status, code };
    }
    // The one 5xx worth naming: the refund is recorded and waiting for the provider.
    if (code === 'PAYMENT_PROVIDER_UNAVAILABLE' && response.status === 503) return { ok: false, status: 503, code };
    return { ok: false, status: 502, code: 'UPSTREAM_UNAVAILABLE' };
  } catch {
    return { ok: false, status: 502, code: 'UPSTREAM_UNAVAILABLE' };
  }
}

/** Authenticated admin GET (server only). */
export function adminGet<T = unknown>(path: string, token: string): Promise<UpstreamResult<T>> {
  return upstream<T>(path, { method: 'GET', bearer: token });
}

export const ADMIN_AUTH = {
  smsRequest: '/v1/admin/auth/sms/request',
  smsVerify: '/v1/admin/auth/sms/verify',
  totpEnroll: '/v1/admin/auth/totp/enroll',
  totpVerify: '/v1/admin/auth/totp/verify',
} as const;
