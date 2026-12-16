/** Pure helpers for tournaments (S3): filters in the URL, signup state, eligibility text and partner links. */
import type { DictKey, Locale } from '@/lib/i18n';
import { INVITE_CODE_RE } from '@/lib/invite-proxy';
import { CLUB_SPORTS, type ClubSport } from '@/modules/clubs/lib/types';
import type { Division, EntryMoney, SignupState, Verdict } from './types';

export type TournamentQuery = { sport?: ClubSport; city?: string; month?: string; cursor?: string };

type Raw = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

export function parseTournamentQuery(raw: Raw): TournamentQuery {
  const out: TournamentQuery = {};
  const sport = first(raw.sport);
  const city = first(raw.city);
  const month = first(raw.month);
  const cursor = first(raw.cursor);
  if ((CLUB_SPORTS as readonly string[]).includes(sport ?? '')) out.sport = sport as ClubSport;
  if (city && /^\d{6}$/.test(city)) out.city = city;
  if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) out.month = month;
  if (cursor && /^[A-Za-z0-9_-]{1,200}$/.test(cursor)) out.cursor = cursor;
  return out;
}

export function tournamentsHref(query: TournamentQuery): string {
  const params = new URLSearchParams();
  for (const key of ['sport', 'city', 'month', 'cursor'] as const) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  const text = params.toString();
  return text ? `/events?${text}` : '/events';
}

export function tournamentsPath(query: TournamentQuery & { clubId?: string; venueId?: string; limit?: number }): string {
  const params = new URLSearchParams({ kind: 'tournament' });
  if (query.sport) params.set('sport', query.sport);
  if (query.city) params.set('cityCode', query.city);
  if (query.month) {
    const [year, month] = query.month.split('-').map(Number) as [number, number];
    params.set('from', `${query.month}-01`);
    params.set('to', `${query.month}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0')}`);
  }
  if (query.clubId) params.set('clubId', query.clubId);
  if (query.venueId) params.set('venueId', query.venueId);
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  return `events?${params.toString()}`;
}

export function eventHref(event: { id: string; kind?: 'game' | 'tournament' }): string {
  return event.kind === 'tournament' ? `/events/${event.id}` : `/meet/${event.id}`;
}

/** 报名中 / 即将开放 / 已截止 / 已结束. */
export function stateOf(event: { signupState: SignupState; endsAt: string; status?: string }, now = new Date()): { key: DictKey; tone: 'ok' | 'warn' | 'neutral' } {
  if (event.status === 'cancelled') return { key: 'ev.state.cancelled', tone: 'neutral' };
  if (event.status === 'completed' || new Date(event.endsAt) <= now) return { key: 'ev.state.ended', tone: 'neutral' };
  if (event.signupState === 'open') return { key: 'ev.state.open', tone: 'ok' };
  return event.signupState === 'not_open' ? { key: 'ev.state.soon', tone: 'warn' } : { key: 'ev.state.closed', tone: 'neutral' };
}

export function dayBlock(startsAt: string, locale: Locale): { day: string; month: string } {
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'zh-CN', { timeZone: 'Asia/Shanghai', ...options }).format(new Date(startsAt));
  return { day: part({ day: 'numeric' }).replace('日', ''), month: part({ month: 'short' }) };
}

export function stamp(value: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'zh-CN', { timeZone: 'Asia/Shanghai', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
}

/** The age window of a division as birth dates, which is how the club wrote it. */
export function birthText(division: Pick<Division, 'birthDateFrom' | 'birthDateTo'>): { key: DictKey; from: string; to: string } {
  const { birthDateFrom: from, birthDateTo: to } = division;
  const key: DictKey = from && to ? 'ev.born.between' : from ? 'ev.born.after' : to ? 'ev.born.before' : 'ev.born.any';
  return { key, from: from ?? '', to: to ?? '' };
}

/** W4: why the server will refuse this member. */
export function verdictKey(verdict: Pick<Verdict, 'code' | 'category'>): DictKey {
  switch (verdict.code) {
    case 'ALREADY_SIGNED_UP':
      return 'games.refusal.signed';
    case 'GUARDIAN_CONSENT_REQUIRED':
    case 'MEMBER_NOT_ACTIVE':
      return 'games.refusal.consent';
    case 'NOT_ELIGIBLE':
      return verdict.category === 'age' ? 'games.refusal.age' : 'games.refusal.sex';
    default:
      return 'ev.refusal.guardian';
  }
}

/** Where the invite code waits, in this tab only, while the visitor signs in. */
export const INVITE_STORE = 'ayd-invite';

export const inviteLink = (origin: string, code: string) => `${origin}/invite#${code}`;

/** Accepts a bare code, `#code` or a whole invite link; anything else is not a code. */
export function parseInviteCode(input: string): string | null {
  const text = input.trim();
  const code = text.includes('#') ? text.slice(text.lastIndexOf('#') + 1) : text;
  return INVITE_CODE_RE.test(code) ? code : null;
}

/** One payment per registration: its unpaid entries, summed from the server's per-entry fees. */
export function duesOf(entries: readonly EntryMoney[]) {
  const dues = new Map<string, { registrationId: string; orderId: string | null; totalFen: number; count: number; expiresAt: string | null }>();
  for (const e of entries) {
    if (!e.paymentDue || !e.registrationId) continue;
    const due = dues.get(e.registrationId) ?? { registrationId: e.registrationId, orderId: null, totalFen: 0, count: 0, expiresAt: null };
    due.orderId ??= e.orderId ?? null;
    due.totalFen += e.feeFen ?? 0;
    due.count += 1;
    // the earliest deadline is the one that matters
    if (e.expiresAt && (!due.expiresAt || e.expiresAt < due.expiresAt)) due.expiresAt = e.expiresAt;
    dues.set(e.registrationId, due);
  }
  return [...dues.values()];
}
