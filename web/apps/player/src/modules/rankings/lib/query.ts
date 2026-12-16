/** Board filters live in the URL (W3); nothing personal goes there. */
import { CLUB_SPORTS, type ClubSport } from '@/modules/clubs/lib/types';
import { isUuid } from '@/lib/uuid';
import { AGE_GROUPS, type AgeGroup, type Discipline } from './types';

export type BoardQuery = { sport: ClubSport; discipline: Discipline; city?: string; club?: string; age?: AgeGroup; cursor?: string };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

export const youthBoard = (age?: AgeGroup) => age?.startsWith('u') ?? false;

export function parseBoardQuery(raw: Record<string, string | string[] | undefined>): BoardQuery {
  const sport = first(raw.sport);
  const out: BoardQuery = { sport: (CLUB_SPORTS as readonly string[]).includes(sport ?? '') ? (sport as ClubSport) : 'badminton', discipline: 'singles' };
  // fencing is singles only
  if (out.sport === 'badminton' && first(raw.discipline) === 'doubles') out.discipline = 'doubles';
  const city = first(raw.city);
  const club = first(raw.club);
  const age = first(raw.age);
  const cursor = first(raw.cursor);
  if (city && /^\d{6}$/.test(city)) out.city = city;
  if (club && isUuid(club)) out.club = club;
  if ((AGE_GROUPS as readonly string[]).includes(age ?? '')) out.age = age as AgeGroup;
  if (out.club && youthBoard(out.age)) {
    delete out.club;
    return out; // A cursor from a different filter cannot be reused.
  }
  if (cursor && /^[A-Za-z0-9_-]{1,200}$/.test(cursor)) out.cursor = cursor;
  return out;
}

export function rankHref(query: BoardQuery): string {
  const params = new URLSearchParams();
  if (query.sport !== 'badminton') params.set('sport', query.sport);
  if (query.discipline !== 'singles' && query.sport === 'badminton') params.set('discipline', query.discipline);
  for (const key of ['city', 'club', 'age', 'cursor'] as const) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  const text = params.toString();
  return text ? `/rank?${text}` : '/rank';
}

export function boardPath(query: BoardQuery, limit = 50): string {
  const params = new URLSearchParams({ sport: query.sport, discipline: query.discipline, limit: String(limit) });
  if (query.city) params.set('cityCode', query.city);
  if (query.club && !youthBoard(query.age)) params.set('clubId', query.club);
  if (query.age) params.set('ageGroup', query.age);
  if (query.cursor) params.set('cursor', query.cursor);
  return `rankings?${params.toString()}`;
}

/** 近30天 with a sign and an arrow, never colour alone. */
export const deltaText = (delta: number) => (delta > 0 ? `↑ +${delta}` : delta < 0 ? `↓ −${-delta}` : '0');
