import type { ApiError } from './errors';

export type ApiOk<T> = { ok: true; status: number; data: T };
export type ApiFail = { ok: false; status: number; error: ApiError; retryAfter?: number };
export type ApiResult<T> = ApiOk<T> | ApiFail;

export function fail(status: number, code: string, requestId?: string, retryAfter?: number): ApiFail {
  return { ok: false, status, error: { code, requestId }, ...(retryAfter ? { retryAfter } : {}) };
}

export function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 && n <= 3600 ? n : undefined;
}

export type Guard<T> = (value: unknown) => value is T;
