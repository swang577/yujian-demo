/** Staff views of `GET /v1/events/manage/**` (backend `events.staff.service.ts`, stages S2 and S3) and the game form. */
import { parseYuanToFen } from '@/lib/money';

export type Sport = 'badminton' | 'fencing';
export type GameStatus = 'draft' | 'published' | 'completed' | 'cancelled';
export type GenderRule = 'open' | 'men' | 'women' | 'mixed';
export type Division = {
  id: string;
  name: string;
  discipline: 'singles' | 'doubles';
  genderRule: GenderRule;
  entryUnit?: 'person' | 'pair';
  birthDateFrom?: string | null;
  birthDateTo?: string | null;
  levelMin: number | null;
  levelMax: number | null;
  capacity: number;
  takenCount: number;
  waitlistCount: number;
  feeFen?: number;
};
export type Game = {
  id: string;
  kind?: 'game' | 'tournament';
  signupOpensAt?: string;
  signupClosesAt?: string;
  refundCutoffHours?: number;
  version?: number;
  /** Only on the read of one event: after the first signup most fields are frozen. */
  hasEntries?: boolean;
  sportId: Sport;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  status: GameStatus;
  venueId: string;
  creatorType: 'player' | 'club';
  hidden: boolean;
  cancelReason: string | null;
  rated?: boolean;
  divisions: Division[];
};
export type RosterRow = {
  entryId: string;
  divisionId: string;
  status: string;
  queuePosition: number | null;
  name: string;
  sex: 'male' | 'female' | 'unspecified';
  age: number | null;
  guardianPhoneMasked: string | null;
  feeFen?: number;
  paymentState?: 'free' | 'paid' | 'unpaid';
  divisionName?: string;
  source?: 'self' | 'household' | 'partner' | 'club';
  expiresAt?: string | null;
  players?: Array<{ memberId?: string | null; position: number; consent: 'accepted' | 'pending'; name: string; sex: 'male' | 'female' | 'unspecified'; age: number | null; guardianPhoneMasked: string | null }>;
};
export type Student = { memberId: string; name: string; sex: 'male' | 'female' | 'unspecified'; age: number | null; consentRequired: boolean };
export type BulkResult = { memberId: string; divisionId: string; ok: boolean; code?: string; category?: string };

export const filled = (game: Game) => ({
  taken: game.divisions.reduce((n, d) => n + d.takenCount, 0),
  capacity: game.divisions.reduce((n, d) => n + d.capacity, 0),
  waiting: game.divisions.reduce((n, d) => n + d.waitlistCount, 0),
});

/** Upcoming: still open for something. Everything ended or cancelled is history. */
export const isUpcoming = (game: Game, now = new Date()) => (game.status === 'draft' || game.status === 'published') && new Date(game.endsAt) >= now;

/** Ended, rated and not yet completed: the results still have to be recorded. */
export const needsResults = (game: Game, now = new Date()) => game.status === 'published' && game.rated === true && new Date(game.endsAt) < now;

export function whenText(game: Pick<Game, 'startsAt' | 'endsAt'>, locale: string): string {
  const zone = 'Asia/Shanghai';
  const day = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'zh-CN', { timeZone: zone, month: 'short', day: 'numeric', weekday: 'short' });
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false });
  const start = new Date(game.startsAt);
  return `${day.format(start)} ${time.format(start)}–${time.format(new Date(game.endsAt))}`;
}

/** Which buttons a game offers, mirroring the backend's status rules. */
export function actionsFor(game: Game, now = new Date()) {
  const live = game.status === 'draft' || game.status === 'published';
  const signupOpen = game.status === 'published' && !game.hidden && new Date(game.startsAt) > now && (!game.signupOpensAt || new Date(game.signupOpensAt) <= now) && (!game.signupClosesAt || new Date(game.signupClosesAt) > now);
  return {
    edit: live && !game.hidden && game.creatorType === 'club' && new Date(game.endsAt) > now,
    delete: game.status === 'draft' && !game.hidden,
    bulk: signupOpen && game.creatorType === 'club',
    publish: game.status === 'draft' && !game.hidden && new Date(game.startsAt) > now,
    cancel: game.status === 'draft' || game.status === 'published',
    complete: game.status === 'published' && new Date(game.startsAt) <= now,
    remove: game.status === 'published',
  };
}

export type Draft = {
  sport: Sport;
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
  /** Per-person fee in yuan and withdrawal cutoff in hours; empty is free and the backend default. */
  fee?: string;
  cutoff?: string;
};

const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);
export type Problem = 'venue' | 'time' | 'lead' | 'capacity' | 'level' | 'title' | 'fee' | 'cutoff';
export const MAX_FEE_FEN = 500_000;
/** Yuan typed by staff to integer fen; null when it is not a valid fee. */
export function feeFen(input: string | undefined): number | null {
  const text = input?.trim() ?? '';
  if (!text) return 0;
  const fen = parseYuanToFen(text);
  return fen !== null && fen <= MAX_FEE_FEN ? fen : null;
}
export const validCutoff = (input: string | undefined) => {
  const n = Number(input || '24');
  return Number.isInteger(n) && n >= 0 && n <= 336;
};

export function draftProblems(draft: Draft, now = new Date()): Problem[] {
  const out: Problem[] = [];
  if (!draft.venueId) out.push('venue');
  const start = at(draft.date, draft.start).getTime();
  if (!(at(draft.date, draft.end).getTime() > start)) out.push('time');
  const lead = start - now.getTime();
  if (!(lead > 0 && lead <= 365 * 86_400_000)) out.push('lead');
  const capacity = Number(draft.capacity);
  if (!Number.isInteger(capacity) || capacity < (draft.genderRule === 'mixed' ? 2 : 1) || capacity > 512) out.push('capacity');
  if (draft.sport === 'badminton' && draft.levelMin && draft.levelMax && Number(draft.levelMin) > Number(draft.levelMax)) out.push('level');
  if (draft.title.trim().length < 2) out.push('title');
  if (feeFen(draft.fee) === null) out.push('fee');
  if (!validCutoff(draft.cutoff)) out.push('cutoff');
  return out;
}

/** Body of `POST /v1/events/manage`: an unrated game with one division. */
export function gameBody(draft: Draft) {
  const fencing = draft.sport === 'fencing';
  const discipline = fencing ? 'singles' : draft.discipline;
  return {
    kind: 'game',
    venueId: draft.venueId,
    sportId: draft.sport,
    title: draft.title.trim(),
    description: draft.description.trim(),
    rated: false,
    refundCutoffHours: Number(draft.cutoff || '24'),
    startsAt: at(draft.date, draft.start).toISOString(),
    endsAt: at(draft.date, draft.end).toISOString(),
    divisions: [
      {
        name: '球局',
        discipline,
        genderRule: discipline === 'singles' && draft.genderRule === 'mixed' ? 'open' : draft.genderRule,
        entryUnit: 'person',
        levelMin: !fencing && draft.levelMin ? Number(draft.levelMin) : null,
        levelMax: !fencing && draft.levelMax ? Number(draft.levelMax) : null,
        capacity: Number(draft.capacity),
        feeFen: feeFen(draft.fee) ?? 0,
      },
    ],
  };
}
