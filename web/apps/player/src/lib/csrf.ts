import { timingSafeEqual } from 'node:crypto';

/** Constant-time compare of the CSRF cookie and the request header. */
export function sameToken(cookie: string | undefined | null, header: string | undefined | null): boolean {
  if (!cookie || !header) return false;
  const a = Buffer.from(cookie);
  const b = Buffer.from(header);
  return a.length === b.length && timingSafeEqual(a, b);
}
