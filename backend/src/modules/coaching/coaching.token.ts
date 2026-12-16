import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { TOKEN_VERSION_MS } from './coaching.policy';

export interface CheckInClaims {
  bookingId: string;
  tenantId: string;
  slotStart: string;
  version: number;
}

export function tokenVersion(now: Date): number {
  return Math.floor(now.getTime() / TOKEN_VERSION_MS);
}

export function checkInUrl(token: string): string {
  return `aiyundong://checkin?token=${encodeURIComponent(token)}`;
}

export function signCheckInToken(secret: string, claims: CheckInClaims): string {
  const body = canonical(claims);
  const mac = createHmac('sha256', secret).update(body).digest();
  return `${Buffer.from(body, 'utf8').toString('base64url')}.${mac.toString('base64url')}`;
}

export function verifyCheckInToken(secret: string, token: string): CheckInClaims | null {
  const dot = token.indexOf('.');
  if (dot <= 0 || token.indexOf('.', dot + 1) !== -1) return null;
  let body = '';
  let provided: Buffer;
  try {
    body = Buffer.from(token.slice(0, dot), 'base64url').toString('utf8');
    provided = Buffer.from(token.slice(dot + 1), 'base64url');
  } catch {
    return null;
  }
  const expected = createHmac('sha256', secret).update(body).digest();
  const left = createHash('sha256').update(expected).digest();
  const right = createHash('sha256').update(provided).digest();
  if (!timingSafeEqual(left, right)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isClaims(parsed)) return null;
  if (canonical(parsed) !== body) return null;
  return parsed;
}

function canonical(claims: CheckInClaims): string {
  return JSON.stringify({
    bookingId: claims.bookingId,
    tenantId: claims.tenantId,
    slotStart: claims.slotStart,
    version: claims.version,
  });
}

function isClaims(value: unknown): value is CheckInClaims {
  if (!value || typeof value !== 'object') return false;
  const claims = value as Record<string, unknown>;
  return (
    typeof claims.bookingId === 'string' &&
    claims.bookingId.length > 0 &&
    typeof claims.tenantId === 'string' &&
    claims.tenantId.length > 0 &&
    typeof claims.slotStart === 'string' &&
    claims.slotStart.length > 0 &&
    typeof claims.version === 'number' &&
    Number.isInteger(claims.version) &&
    claims.version >= 0 &&
    !('phone' in claims)
  );
}
