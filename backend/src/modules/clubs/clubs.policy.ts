export const CLUB_SPORTS = ['fencing', 'badminton'] as const;
export type ClubSport = (typeof CLUB_SPORTS)[number];

export type HiddenBy = 'merchant' | 'admin' | 'system';
export type ProfileStatus = 'draft' | 'published' | 'hidden';

export const PUBLIC_READ_LIMIT = 120;
export const PUBLIC_READ_WINDOW_MS = 60_000;
export const MERCHANT_WRITE_LIMIT = 60;
export const MERCHANT_WRITE_WINDOW_MS = 60 * 60 * 1000;

export const SUSPENDED_REASON = 'tenant_suspended';

/** A hide by an admin or by the system can only be lifted by the platform. */
export function hiddenByPlatform(hiddenBy: HiddenBy | null): boolean {
  return hiddenBy === 'admin' || hiddenBy === 'system';
}

/**
 * The state an admin restore should return to. The first platform hide records it; later platform hides keep it.
 */
export function restoreTarget<S extends ProfileStatus>(current: { status: S; hiddenBy: HiddenBy | null; restoreTo: S | null }): S {
  if (hiddenByPlatform(current.hiddenBy) && current.restoreTo) return current.restoreTo;
  return current.status;
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export interface ClubCursor {
  publishedAt: string;
  tenantId: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeClubCursor(cursor: ClubCursor): string {
  return Buffer.from(JSON.stringify([cursor.publishedAt, cursor.tenantId]), 'utf8').toString('base64url');
}

export function decodeClubCursor(value: string): ClubCursor | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return null;
  const [publishedAt, tenantId] = parsed as unknown[];
  if (typeof publishedAt !== 'string' || typeof tenantId !== 'string') return null;
  if (Number.isNaN(Date.parse(publishedAt)) || new Date(publishedAt).toISOString() !== publishedAt) return null;
  if (!UUID_RE.test(tenantId)) return null;
  return { publishedAt, tenantId };
}
