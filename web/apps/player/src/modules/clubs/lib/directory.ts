/** Pure helpers: filters in the URL (W3), unit labels and what a venue page may link to. */
import { CLUB_SPORTS, type ClubSport, type Venue } from './types';

export type Query = { sport?: ClubSport; city?: string; district?: string; q?: string; cursor?: string };

type Raw = Record<string, string | string[] | undefined>;
const REGION = /^\d{6}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,200}$/;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

/** Anything the backend would refuse is dropped, so a hand-edited URL still shows the directory. */
export function parseQuery(raw: Raw): Query {
  const sport = first(raw.sport);
  const city = first(raw.city);
  const district = first(raw.district);
  const q = first(raw.q)?.slice(0, 50);
  const cursor = first(raw.cursor);
  const out: Query = {};
  if ((CLUB_SPORTS as readonly string[]).includes(sport ?? '')) out.sport = sport as ClubSport;
  if (city && REGION.test(city)) out.city = city;
  if (district && REGION.test(district)) out.district = district;
  if (q) out.q = q;
  if (cursor && CURSOR.test(cursor)) out.cursor = cursor;
  return out;
}

export function clubsHref(query: Query): string {
  const params = new URLSearchParams();
  for (const key of ['sport', 'city', 'district', 'q', 'cursor'] as const) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  const text = params.toString();
  return text ? `/clubs?${text}` : '/clubs';
}

/** The backend's parameter names differ from the short ones in the address bar. */
export function listPath(query: Query): string {
  const params = new URLSearchParams();
  if (query.sport) params.set('sport', query.sport);
  if (query.city) params.set('cityCode', query.city);
  if (query.district) params.set('districtCode', query.district);
  if (query.q) params.set('q', query.q);
  if (query.cursor) params.set('cursor', query.cursor);
  const text = params.toString();
  return text ? `clubs?${text}` : 'clubs';
}

export type UnitKey = 'clubs.units.badminton' | 'clubs.units.fencing' | 'clubs.units.mixed';
export function unitKey(sports: readonly string[]): UnitKey {
  if (sports.length === 1 && sports[0] === 'badminton') return 'clubs.units.badminton';
  if (sports.length === 1 && sports[0] === 'fencing') return 'clubs.units.fencing';
  return 'clubs.units.mixed';
}

/**
 * The public venue carries no C5 location id, and the site books exactly one location. It is the same
 * place when merchant and street address both match.
 */
export function bookable(venue: Pick<Venue, 'tenantId' | 'addressLine' | 'sports'>, booking: { tenantId: string; addressLine: string; sportId: string }): boolean {
  return venue.tenantId === booking.tenantId && venue.addressLine === booking.addressLine && venue.sports.includes(booking.sportId);
}
