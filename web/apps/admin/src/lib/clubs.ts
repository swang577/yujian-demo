/** Read shapes for the clubs page, and the hidden list rebuilt from the audit log. */
import type { AuditEntry } from './views';

export type PublicVenue = { id: string; tenantId: string; clubName: string; name: string; addressLine: string; cityName: string; districtName: string };
export type PublicClubList = { items: Array<{ tenantId: string; displayName: string; venues: PublicVenue[] }>; nextCursor: string | null };
export type ClubModerationItem = {
  type: 'profile' | 'venue';
  id: string;
  tenantId: string;
  current: Record<string, string>;
  pending: Record<string, string>;
};
export type ClubModerationQueue = { items: ClubModerationItem[] };

export const HIDE_ACTIONS = ['clubs.profile_admin_hidden', 'clubs.profile_system_hidden', 'clubs.venue_admin_hidden'] as const;
export const RESTORE_ACTIONS = ['clubs.profile_admin_restored', 'clubs.venue_admin_restored'] as const;

export type HiddenItem = { target: 'club' | 'venue'; id: string; at: string; reason: string; bySystem: boolean };

/**
 * The backend has no list of hidden items, so it is derived: per target, the newest platform action
 * decides. Restored items drop out.
 */
export function hiddenFromAudit(entries: readonly AuditEntry[]): HiddenItem[] {
  const newest = new Map<string, AuditEntry>();
  for (const entry of entries) {
    const key = `${entry.targetType} ${entry.targetId}`;
    const seen = newest.get(key);
    if (!seen || entry.createdAt > seen.createdAt) newest.set(key, entry);
  }
  return [...newest.values()]
    .filter((e) => (HIDE_ACTIONS as readonly string[]).includes(e.action))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((e) => ({
      target: e.targetType === 'venue' ? 'venue' : 'club',
      id: e.targetId,
      at: e.createdAt,
      reason: String((e.metadata as { reason?: unknown } | null)?.reason ?? ''),
      bySystem: e.action === 'clubs.profile_system_hidden',
    }));
}
