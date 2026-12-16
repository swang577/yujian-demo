import type { Role, StaffRow } from './types';

/** Mainland mobile: 11 digits starting 1[3-9]. Spaces, dashes and an optional +86 are stripped. */
export function normalizePhone(input: string): { ok: true; e164: string } | { ok: false } {
  const digits = input.replace(/[\s-]/g, '').replace(/^\+86/, '');
  return /^1[3-9]\d{9}$/.test(digits) ? { ok: true, e164: `+86${digits}` } : { ok: false };
}

const UUID_FIND = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** Accepts a bare id or a pasted link such as https://host/join/<id>. */
export function extractInvitationId(text: string): string | null {
  return UUID_FIND.exec(text)?.[0].toLowerCase() ?? null;
}

export function canWriteStaff(role: string): boolean {
  return role === 'owner' || role === 'manager';
}

/** Cosmetic guard; the backend answers LAST_OWNER_REQUIRED anyway. */
export function isLastActiveOwner(row: StaffRow, rows: StaffRow[]): boolean {
  return row.role === 'owner' && row.status === 'active' && rows.filter((r) => r.role === 'owner' && r.status === 'active').length === 1;
}

export function assignableRoles(myRole: string): Role[] {
  return myRole === 'owner' ? ['owner', 'manager', 'front_desk', 'coach'] : ['manager', 'front_desk', 'coach'];
}

export function memberLabel(row: StaffRow, meId: string | null, locale: 'zh-CN' | 'en'): string {
  if (row.id === meId) return locale === 'en' ? 'Me' : '我';
  return `${locale === 'en' ? 'Member' : '成员'} · ${row.id.slice(-4)}`;
}
