import 'server-only';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { bookingVenue } from '@/modules/booking/lib/venue';
import type { ApiResult, Guard } from './api-result';
import { ACCESS_COOKIE, REFRESH_COOKIE } from './cookies';
import { loadActiveMemberId, loadHouseholds, loadMe } from './data';
import { requireSession } from './guard';
import { serverGet } from './server-fetch';
import { listUnder, type ClassSession, type ClassTemplate, type Coach, type LessonPackage, type Weapon } from './svc-types';
import { isUuid } from './uuid';

/**
 * The backend lists coaches, classes and packages per tenant and has no public tenant search, so the
 * venues this site serves are configured: PLAYER_TENANT_IDS (comma separated), else the venue that
 * court booking is configured for.
 */
export function tenantIds(raw: string | undefined = process.env.PLAYER_TENANT_IDS): string[] {
  const listed = (raw ?? '').split(',').map((s) => s.trim()).filter(isUuid);
  return listed.length > 0 ? [...new Set(listed)] : [bookingVenue().tenantId];
}

/** Public read that keeps the viewer's flags (liked, saved) when signed in and still works when not. */
export async function openGet<T>(path: string, guard?: Guard<T>): Promise<ApiResult<T>> {
  if ((await cookies()).get(ACCESS_COOKIE)?.value) {
    const r = await serverGet<T>(path, guard);
    if (r.ok || r.status !== 401) return r;
  }
  return serverGet<T>(path, guard, { auth: false });
}

export type Viewer = {
  signedIn: boolean;
  accountId: string | null;
  members: Array<{ id: string; name: string }>;
  activeMemberId: string | null;
};

/** Guest, or signed in with the active members. An expired access cookie renews first. */
export const loadViewer = cache(async (path: string): Promise<Viewer> => {
  const me = await loadMe();
  if (!me.ok) {
    if ((await cookies()).get(REFRESH_COOKIE)?.value) requireSession(me, path);
    return { signedIn: false, accountId: null, members: [], activeMemberId: null };
  }
  const households = await loadHouseholds();
  const members = households.ok ? households.data.flatMap((h) => h.members).filter((m) => m.status === 'active') : [];
  const active = await loadActiveMemberId();
  return {
    signedIn: true,
    accountId: me.data.id,
    members: members.map((m) => ({ id: m.id, name: m.name })),
    activeMemberId: members.some((m) => m.id === active) ? active : (members[0]?.id ?? null),
  };
});

/** Merge one list across the configured venues; the first failure is reported, partial data is kept. */
async function perTenant<K extends string, T>(key: K, path: (tenantId: string) => string): Promise<{ items: T[]; error: ApiResult<never> | null }> {
  const results = await Promise.all(tenantIds().map((id) => serverGet<Record<K, T[]>>(path(id), listUnder<K, T>(key), { auth: false })));
  const items: T[] = [];
  let error: ApiResult<never> | null = null;
  for (const r of results) {
    if (r.ok) items.push(...r.data[key]);
    else error ??= r;
  }
  return { items, error };
}

const byWeapon = (weapon: Weapon | null) => (weapon ? `?weapon=${weapon}` : '');
export const loadCoaches = cache((weapon: Weapon | null = null) => perTenant<'coaches', Coach>('coaches', (t) => `coaching/tenants/${t}/coaches${byWeapon(weapon)}`));
export const loadTemplates = cache((weapon: Weapon | null = null) => perTenant<'templates', ClassTemplate>('templates', (t) => `classes/tenants/${t}/templates${byWeapon(weapon)}`));
export const loadClassSessions = cache((from: string, to: string) => perTenant<'sessions', ClassSession>('sessions', (t) => `classes/sessions?tenantId=${t}&from=${from}&to=${to}`));
export const loadPackages = cache(() => perTenant<'products', LessonPackage>('products', (t) => `packages/tenants/${t}/products`));
