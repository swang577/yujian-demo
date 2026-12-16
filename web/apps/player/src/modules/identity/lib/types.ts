export type Me = { id: string; roles: string[]; phoneMasked: string; realNameStatus?: string; deletionScheduledAt?: string | null };
export type DeviceSession = { id: string; label: string; platform: string; lastSeenAt: string; current: boolean };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isMe(v: unknown): v is Me {
  return isObj(v) && typeof v.id === 'string' && Array.isArray(v.roles) && typeof v.phoneMasked === 'string';
}
export function isSessionList(v: unknown): v is { sessions: DeviceSession[] } {
  return isObj(v) && Array.isArray(v.sessions) && v.sessions.every((s) => isObj(s) && typeof s.id === 'string' && typeof s.platform === 'string');
}
export type InboxItem = { id: string; category: string; readAt: string | null };
export function isInbox(v: unknown): v is { items: InboxItem[]; nextCursor: string | null } {
  return isObj(v) && Array.isArray(v.items) && v.items.every((i) => isObj(i) && typeof i.id === 'string');
}
