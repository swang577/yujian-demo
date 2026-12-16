import { timingSafeEqual } from 'node:crypto';
import { CSRF_COOKIE, CSRF_HEADER } from './cookies';

export function cookiesAreSecure(): boolean {
  return process.env.APP_ENV !== 'local';
}

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) {
    return undefined;
  }
  for (const part of header.split(';')) {
    const [rawName, ...rest] = part.trim().split('=');
    if (rawName === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export type CookieSpec = {
  name: string;
  value: string;
  maxAge: number;
  httpOnly: boolean;
  sameSite: 'Lax' | 'Strict';
  path: string;
};

export function serializeCookie(spec: CookieSpec): string {
  const parts = [
    `${spec.name}=${encodeURIComponent(spec.value)}`,
    `Path=${spec.path}`,
    `Max-Age=${spec.maxAge}`,
    `SameSite=${spec.sameSite}`,
  ];
  if (cookiesAreSecure()) {
    parts.push('Secure');
  }
  if (spec.httpOnly) {
    parts.push('HttpOnly');
  }
  return parts.join('; ');
}

export function expireCookie(name: string, path: string, sameSite: 'Lax' | 'Strict' = 'Lax', httpOnly = true): string {
  return serializeCookie({ name, value: '', maxAge: 0, httpOnly, sameSite, path });
}

export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Double-submit check: header `x-csrf-token` must equal cookie `ayd_admin_csrf`, constant time. */
export function csrfMatches(request: Request): boolean {
  const header = request.headers.get(CSRF_HEADER);
  const cookie = readCookie(request.headers.get('cookie'), CSRF_COOKIE);
  return Boolean(header && cookie && safeEqual(header, cookie));
}
