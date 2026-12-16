/** Pure helpers for casual games: filters in the URL (W3), labels, eligibility (W4) and the create form. */
import type { DictKey, Locale } from '@/lib/i18n';
import { isIsoDate, todayShanghai } from '@/lib/time';
import { CLUB_SPORTS, type ClubSport } from '@/modules/clubs/lib/types';
import type { MemberSummary } from '@/modules/profiles/lib/types';
import type { DetailEntry, Division, EntryStatus, GenderRule } from './types';

export const LEVELS = [1, 2, 3, 4, 5] as const;
export const GAME_TYPES = ['doubles', 'mixed', 'singles'] as const;
export type GameType = (typeof GAME_TYPES)[number];
export type GameQuery = { sport?: ClubSport; city?: string; district?: string; level?: number; type?: GameType; date?: string; cursor?: string };

type Raw = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

/** Anything the backend would refuse is dropped, so a hand-edited URL still shows the list. */
export function parseGameQuery(raw: Raw): GameQuery {
  const out: GameQuery = {};
  const sport = first(raw.sport);
  const city = first(raw.city);
  const district = first(raw.district);
  const level = Number(first(raw.level));
  const type = first(raw.type);
  const date = first(raw.date);
  const cursor = first(raw.cursor);
  if ((CLUB_SPORTS as readonly string[]).includes(sport ?? '')) out.sport = sport as ClubSport;
  if (city && /^\d{6}$/.test(city)) out.city = city;
  if (district && /^\d{6}$/.test(district)) out.district = district;
  if ((LEVELS as readonly number[]).includes(level)) out.level = level;
  if ((GAME_TYPES as readonly string[]).includes(type ?? '')) out.type = type as GameType;
  if (date && isIsoDate(date)) out.date = date;
  if (cursor && /^[A-Za-z0-9_-]{1,200}$/.test(cursor)) out.cursor = cursor;
  return out;
}

export function gamesHref(query: GameQuery): string {
  const params = new URLSearchParams();
  for (const key of ['sport', 'city', 'district', 'level', 'type', 'date', 'cursor'] as const) {
    const value = query[key];
    if (value) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `/meet?${text}` : '/meet';
}

export function gamesPath(query: GameQuery & { clubId?: string; venueId?: string; limit?: number }): string {
  const params = new URLSearchParams({ kind: 'game' });
  if (query.sport) params.set('sport', query.sport);
  if (query.city) params.set('cityCode', query.city);
  if (query.district) params.set('districtCode', query.district);
  if (query.level) params.set('level', String(query.level));
  if (query.type === 'mixed') params.set('genderRule', 'mixed');
  else if (query.type) params.set('discipline', query.type);
  if (query.date) {
    params.set('from', query.date);
    params.set('to', query.date);
  }
  if (query.clubId) params.set('clubId', query.clubId);
  if (query.venueId) params.set('venueId', query.venueId);
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  return `events?${params.toString()}`;
}

/** "12月14日周一 19:00–21:00", always in Shanghai time. */
export function whenText(startsAt: string, endsAt: string, locale: Locale): string {
  const zone = 'Asia/Shanghai';
  const tag = locale === 'zh-CN' ? 'zh-CN' : 'en-GB';
  const day = new Intl.DateTimeFormat(tag, { timeZone: zone, month: 'short', day: 'numeric', weekday: 'short' }).format(new Date(startsAt));
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day} ${time.format(new Date(startsAt))}–${time.format(new Date(endsAt))}`;
}

export function levelRange(min: number | null, max: number | null): { key: DictKey; n: string } {
  if (min === null && max === null) return { key: 'games.level.any', n: '' };
  if (min !== null && max !== null) return { key: 'games.level.n', n: min === max ? String(min) : `${min}–${max}` };
  return min !== null ? { key: 'games.level.from', n: String(min) } : { key: 'games.level.to', n: String(max) };
}

export const typeKey = (division: { discipline: string; genderRule?: string }): DictKey =>
  division.genderRule === 'mixed' ? 'games.type.mixed' : division.discipline === 'singles' ? 'games.type.singles' : 'games.type.doubles';

export type StatusView = { key: DictKey; tone: 'ok' | 'warn' | 'neutral' };

export function statusView(status: EntryStatus, cancelReason?: string | null): StatusView {
  if (status === 'confirmed') return { key: 'games.status.confirmed', tone: 'ok' };
  if (status === 'waitlisted') return { key: 'games.status.waitlisted', tone: 'warn' };
  if (status === 'pending_payment') return { key: 'ev.status.unpaid', tone: 'warn' };
  if (status === 'offered') return { key: 'ev.status.offer', tone: 'warn' };
  if (status !== 'cancelled') return { key: 'games.status.pending', tone: 'warn' };
  if (cancelReason === 'payment_timeout') return { key: 'ev.status.released', tone: 'neutral' };
  if (cancelReason === 'event_cancelled') return { key: 'games.status.eventCancelled', tone: 'neutral' };
  if (cancelReason === 'removed_by_host') return { key: 'games.status.removed', tone: 'neutral' };
  return { key: 'games.status.cancelled', tone: 'neutral' };
}

export type Refusal = 'signed' | 'consent' | 'sex' | 'age';

/** W4: why this member cannot be picked. The server is the authority; this only saves a refused request. */
export function refusalFor(
  member: Pick<MemberSummary, 'id' | 'sex' | 'status' | 'isMinorUnder14'>,
  division: Pick<Division, 'id' | 'genderRule' | 'birthDateFrom' | 'birthDateTo'>,
  mine: readonly DetailEntry[],
  dateOfBirth?: string,
): Refusal | null {
  if (mine.some((e) => e.memberId === member.id && e.divisionId === division.id && e.status !== 'cancelled')) return 'signed';
  if (member.status !== 'active') return 'consent';
  const rule: GenderRule = division.genderRule;
  if ((rule === 'men' && member.sex !== 'male') || (rule === 'women' && member.sex !== 'female') || (rule === 'mixed' && member.sex === 'unspecified')) return 'sex';
  if (dateOfBirth && ((division.birthDateFrom && dateOfBirth < division.birthDateFrom) || (division.birthDateTo && dateOfBirth > division.birthDateTo))) return 'age';
  return null;
}

/* ---------- create a game ---------- */

export type GameDraft = {
  sport: ClubSport;
  venueId: string;
  date: string;
  start: string;
  end: string;
  discipline: 'singles' | 'doubles';
  genderRule: GenderRule;
  capacity: string;
  levelMin: string;
  levelMax: string;
  title: string;
  description: string;
  /** 积分局: the host club records the result. */
  ranked: boolean;
};

export const emptyDraft = (now = new Date()): GameDraft => ({
  sport: 'badminton',
  venueId: '',
  date: todayShanghai(new Date(now.getTime() + 86_400_000)),
  start: '19:00',
  end: '21:00',
  discipline: 'doubles',
  genderRule: 'open',
  capacity: '4',
  levelMin: '',
  levelMax: '',
  title: '',
  description: '',
  ranked: false,
});

const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);
export type DraftProblem = 'venue' | 'time' | 'lead' | 'capacity' | 'level' | 'title';

export function draftProblems(draft: GameDraft, now = new Date()): DraftProblem[] {
  const out: DraftProblem[] = [];
  if (!draft.venueId) out.push('venue');
  const start = at(draft.date, draft.start).getTime();
  const end = at(draft.date, draft.end).getTime();
  if (!(end > start)) out.push('time');
  const lead = start - now.getTime();
  if (!(lead > 3_600_000 && lead <= 60 * 86_400_000)) out.push('lead');
  const capacity = Number(draft.capacity);
  const least = draft.genderRule === 'mixed' ? 2 : 1;
  if (!Number.isInteger(capacity) || capacity < least || capacity > 512) out.push('capacity');
  if (draft.sport === 'badminton' && draft.levelMin && draft.levelMax && Number(draft.levelMin) > Number(draft.levelMax)) out.push('level');
  if (draft.title.trim().length < 2) out.push('title');
  return out;
}

/** The request body of `POST /v1/events/games`. No fee: games are free. Fencing is singles only, without levels. */
export function gameBody(draft: GameDraft) {
  const fencing = draft.sport === 'fencing';
  const discipline = fencing ? 'singles' : draft.discipline;
  return {
    kind: 'game' as const,
    venueId: draft.venueId,
    sportId: draft.sport,
    title: draft.title.trim(),
    description: draft.description.trim(),
    rated: draft.ranked,
    startsAt: at(draft.date, draft.start).toISOString(),
    endsAt: at(draft.date, draft.end).toISOString(),
    divisions: [
      {
        name: '球局',
        discipline,
        genderRule: discipline === 'singles' && draft.genderRule === 'mixed' ? 'open' : draft.genderRule,
        entryUnit: 'person' as const,
        levelMin: !fencing && draft.levelMin ? Number(draft.levelMin) : null,
        levelMax: !fencing && draft.levelMax ? Number(draft.levelMax) : null,
        capacity: Number(draft.capacity),
        feeFen: 0,
      },
    ],
  };
}

/**
 * The cancel dialog's money facts. `paidFen` is set only for a confirmed entry with a fee; an unpaid paid entry
 * still has `feeFen`, so it is never worded as free. Only the registrant is given an `orderId`.
 */
export const moneyOf = (entry: { status: EntryStatus; feeFen?: number; refundOnCancel?: number; orderId?: string | null }) => ({
  status: entry.status,
  feeFen: entry.feeFen ?? 0,
  paidFen: entry.status === 'confirmed' ? (entry.feeFen ?? 0) : 0,
  refundFen: entry.refundOnCancel ?? 0,
  payer: Boolean(entry.orderId),
});
