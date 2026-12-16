import { isUuid } from '@/lib/uuid';

export const EXPIRY_DAYS = [30, 90, 365] as const;
export type ExpiryDays = (typeof EXPIRY_DAYS)[number];

export type GrantInput = { sportId: string; tenantId: string; coachAccountId: string; days: number };
export type GrantErrors = Partial<Record<'sportId' | 'tenantId' | 'coachAccountId' | 'days', 'required' | 'uuid'>>;

/** Ids are checked as UUIDs before any request: the backend answers 500 to malformed ids (gap G9). */
export function validateGrant(input: GrantInput): GrantErrors {
  const e: GrantErrors = {};
  if (!input.sportId) e.sportId = 'required';
  if (!input.tenantId.trim()) e.tenantId = 'required';
  else if (!isUuid(input.tenantId.trim())) e.tenantId = 'uuid';
  if (!input.coachAccountId.trim()) e.coachAccountId = 'required';
  else if (!isUuid(input.coachAccountId.trim())) e.coachAccountId = 'uuid';
  if (!(EXPIRY_DAYS as readonly number[]).includes(input.days)) e.days = 'required';
  return e;
}

export type StoredGrant = { id: string; sportId: string; expiresAt: string };

const storeKey = (memberId: string) => `ayd_player_grants_${memberId}`;

/** The backend cannot list a guardian's grants (gap G4), so this session keeps ids only. */
export function loadStoredGrants(storage: Pick<Storage, 'getItem'>, memberId: string): StoredGrant[] {
  try {
    const raw = storage.getItem(storeKey(memberId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((g): g is StoredGrant => typeof g === 'object' && g !== null && isUuid((g as StoredGrant).id) && typeof (g as StoredGrant).expiresAt === 'string' && typeof (g as StoredGrant).sportId === 'string')
      : [];
  } catch {
    return [];
  }
}

export function saveStoredGrants(storage: Pick<Storage, 'setItem'>, memberId: string, grants: StoredGrant[]): void {
  try {
    storage.setItem(storeKey(memberId), JSON.stringify(grants));
  } catch {
    // Private mode or quota: the list is a convenience only.
  }
}
