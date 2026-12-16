import { serverBaseUrl } from '@aiyundong/api-client/server';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { ACCESS_COOKIE, TENANT_COOKIE } from './cookies';
import { pickTenant, type TenantInfo } from './tenant';

export type Venue = {
  tenantId: string;
  tenantName: string;
  role: string;
  locationId: string;
  locationName: string;
  addressLine: string;
};

export type VenueLoad =
  | { ok: true; venue: Venue }
  | { ok: false; reason: 'no_session' | 'no_venue' | 'unavailable' };

async function get(path: string, token: string, tenantId?: string): Promise<Response> {
  const headers: Record<string, string> = { accept: 'application/json', authorization: `Bearer ${token}` };
  if (tenantId) headers['x-tenant-id'] = tenantId;
  return fetch(`${serverBaseUrl()}${path}`, { headers, cache: 'no-store' });
}

export type TenantsLoad = { ok: true; tenants: TenantInfo[] } | { ok: false; reason: 'no_session' | 'unavailable' };

/** The signed-in user's tenants (any status or type). Once per request. */
export const loadTenants = cache(async (renewed?: string): Promise<TenantsLoad> => {
  const token = renewed ?? (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) return { ok: false, reason: 'no_session' };
  try {
    const res = await get('/v1/me/tenants', token);
    if (res.status === 401) return { ok: false, reason: 'no_session' };
    if (!res.ok) return { ok: false, reason: 'unavailable' };
    const { tenants } = (await res.json()) as { tenants: TenantInfo[] };
    return { ok: true, tenants };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
});

/**
 * Resolve the active verified venue (tenant cookie when still valid, else the first one) and its
 * primary location. Once per request. A route handler that has just renewed the session passes the
 * new access token, because the request's cookie still holds the old one (or none).
 */
export const loadVenue = cache(async (renewed?: string): Promise<VenueLoad> => {
  const jar = await cookies();
  const token = renewed ?? jar.get(ACCESS_COOKIE)?.value;
  if (!token) return { ok: false, reason: 'no_session' };
  try {
    const loaded = renewed ? await loadTenants(renewed) : await loadTenants();
    if (!loaded.ok) return { ok: false, reason: loaded.reason };
    const tenant = pickTenant(loaded.tenants, jar.get(TENANT_COOKIE)?.value);
    if (!tenant) return { ok: false, reason: 'no_venue' };
    const locRes = await get(`/v1/tenants/${tenant.id}/locations`, token, tenant.id);
    if (locRes.status === 401) return { ok: false, reason: 'no_session' };
    if (!locRes.ok) return { ok: false, reason: 'unavailable' };
    const { locations } = (await locRes.json()) as {
      locations: Array<{ id: string; name: string; addressLine: string; isPrimary: boolean }>;
    };
    const location = locations.find((l) => l.isPrimary) ?? locations[0];
    if (!location) return { ok: false, reason: 'no_venue' };
    return {
      ok: true,
      venue: {
        tenantId: tenant.id,
        tenantName: tenant.displayName,
        role: tenant.role,
        locationId: location.id,
        locationName: location.name,
        addressLine: location.addressLine,
      },
    };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
});

export type Slot = {
  id: string;
  startAt: string;
  endAt: string;
  status: 'free' | 'held' | 'booked' | 'blocked' | string;
  displayLocal: { date: string; start: string; end: string };
  priceFen: number;
};
export type GridResource = { id: string; name: string; displayIndex: number; slots: Slot[] };
export type Grid = { timezone: string; locationId: string; date: string; resources: GridResource[] };

export type DaySheetRow = {
  kind: string;
  /** A slot id, or the class session id for `class_session` rows. */
  id: string;
  bookingType: 'court_booking' | 'lesson_booking' | string | null;
  bookingId: string | null;
  customerLabel: string;
  resource: string;
  startAt: string;
  endAt: string;
  checkInStatus: string;
  source: 'platform' | 'front_desk' | string;
};

/** Server-side read used by server components. Returns null on any failure. */
export async function readJson<T>(path: string, venue: Venue): Promise<T | null> {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) return null;
  try {
    const res = await get(path, token, venue.tenantId);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Like readJson but keeps the HTTP status, so pages can tell 403 (no access) from a failure. */
export async function readResult<T>(path: string, venue: Venue): Promise<{ status: number; data: T | null }> {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) return { status: 401, data: null };
  try {
    const res = await get(path, token, venue.tenantId);
    return { status: res.status, data: res.ok ? ((await res.json()) as T) : null };
  } catch {
    return { status: 0, data: null };
  }
}

export function todayLocal(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
}
