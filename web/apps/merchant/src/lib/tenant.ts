export type TenantInfo = { id: string; type: string; displayName: string; status: string; role: string };

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The merchant console is venue-first: only verified venues and clubs can be active for now. */
export function isSelectable(t: TenantInfo): boolean {
  return (t.type === 'venue' || t.type === 'club') && t.status === 'verified';
}

/** Honour the stored tenant cookie only if it is still a selectable tenant of the user; else the first one. */
export function pickTenant(tenants: TenantInfo[], cookieValue: string | undefined): TenantInfo | undefined {
  const usable = tenants.filter(isSelectable);
  return usable.find((t) => t.id === cookieValue) ?? usable[0];
}
