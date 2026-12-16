/** The tournament form (S3): draft, checks and request bodies of `POST`/`PATCH /v1/events/manage`. */
import { fenToYuanString } from '@/lib/money';
import { feeFen, type Game, type GenderRule, type Sport } from './games';

export type DivisionDraft = {
  id?: string;
  name: string;
  discipline: 'singles' | 'doubles';
  genderRule: GenderRule;
  entryUnit: 'person' | 'pair';
  birthDateFrom: string;
  birthDateTo: string;
  levelMin: string;
  levelMax: string;
  capacity: string;
  /** Yuan; empty is free. */
  fee?: string;
};
export type TournamentDraft = {
  sport: Sport;
  venueId: string;
  title: string;
  description: string;
  date: string;
  start: string;
  endDate: string;
  end: string;
  /** `YYYY-MM-DDTHH:mm` in Shanghai; empty keeps the backend default (now, and the start). */
  opens: string;
  closes: string;
  cutoff: string;
  divisions: DivisionDraft[];
};

export const emptyDivision = (): DivisionDraft => ({ name: '', discipline: 'singles', genderRule: 'open', entryUnit: 'person', birthDateFrom: '', birthDateTo: '', levelMin: '', levelMax: '', capacity: '16' });

/** An instant as Shanghai wall-clock `YYYY-MM-DDTHH:mm`. */
export const localStamp = (iso: string) => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 16);
const at = (value: string) => new Date(`${value}:00+08:00`);

export function draftFromEvent(event: Game): TournamentDraft {
  const [date, start] = localStamp(event.startsAt).split('T') as [string, string];
  const [endDate, end] = localStamp(event.endsAt).split('T') as [string, string];
  return {
    sport: event.sportId,
    venueId: event.venueId,
    title: event.title,
    description: event.description,
    date,
    start,
    endDate,
    end,
    opens: event.signupOpensAt ? localStamp(event.signupOpensAt) : '',
    closes: event.signupClosesAt && event.signupClosesAt !== event.startsAt ? localStamp(event.signupClosesAt) : '',
    cutoff: String(event.refundCutoffHours ?? 24),
    divisions: event.divisions.map((d) => ({
      id: d.id,
      name: d.name,
      discipline: d.discipline,
      genderRule: d.genderRule,
      entryUnit: d.entryUnit ?? 'person',
      birthDateFrom: d.birthDateFrom ?? '',
      birthDateTo: d.birthDateTo ?? '',
      levelMin: d.levelMin === null ? '' : String(d.levelMin),
      levelMax: d.levelMax === null ? '' : String(d.levelMax),
      capacity: String(d.capacity),
      fee: d.feeFen ? fenToYuanString(d.feeFen) : '',
    })),
  };
}

export type TournamentProblem = 'venue' | 'title' | 'time' | 'lead' | 'length' | 'window' | 'cutoff' | 'divisionName' | 'capacity' | 'birth' | 'level' | 'fee';

export function tournamentProblems(draft: TournamentDraft, now = new Date()): TournamentProblem[] {
  const out = new Set<TournamentProblem>();
  if (!draft.venueId) out.add('venue');
  if (draft.title.trim().length < 2) out.add('title');
  const start = at(`${draft.date}T${draft.start}`).getTime();
  const end = at(`${draft.endDate}T${draft.end}`).getTime();
  if (!(end > start)) out.add('time');
  else if (end - start > 14 * 86_400_000) out.add('length');
  if (!(start > now.getTime() && start - now.getTime() <= 365 * 86_400_000)) out.add('lead');
  const opens = draft.opens ? at(draft.opens).getTime() : now.getTime();
  const closes = draft.closes ? at(draft.closes).getTime() : start;
  if (!(closes <= start && closes > now.getTime() && opens < closes)) out.add('window');
  const cutoff = Number(draft.cutoff);
  if (!Number.isInteger(cutoff) || cutoff < 0 || cutoff > 336) out.add('cutoff');
  for (const d of draft.divisions) {
    const capacity = Number(d.capacity);
    if (!d.name.trim()) out.add('divisionName');
    if (feeFen(d.fee) === null) out.add('fee');
    if (!Number.isInteger(capacity) || capacity < (d.genderRule === 'mixed' && d.entryUnit === 'person' ? 2 : 1) || capacity > 512) out.add('capacity');
    if (d.birthDateFrom && d.birthDateTo && d.birthDateFrom > d.birthDateTo) out.add('birth');
    if (draft.sport === 'badminton' && d.levelMin && d.levelMax && Number(d.levelMin) > Number(d.levelMax)) out.add('level');
  }
  return [...out];
}

/** Fencing is singles only; pairs and mixed exist only in doubles. */
export function normalise(d: DivisionDraft, sport: Sport): DivisionDraft {
  const discipline = sport === 'fencing' ? 'singles' : d.discipline;
  const doubles = discipline === 'doubles';
  return {
    ...d,
    discipline,
    entryUnit: doubles ? d.entryUnit : 'person',
    genderRule: !doubles && d.genderRule === 'mixed' ? 'open' : d.genderRule,
    levelMin: sport === 'fencing' ? '' : d.levelMin,
    levelMax: sport === 'fencing' ? '' : d.levelMax,
  };
}

/** Tournaments are rated by rule (results arrive later) and fees are sent as integer fen. */
export function tournamentBody(draft: TournamentDraft) {
  return {
    kind: 'tournament',
    venueId: draft.venueId,
    sportId: draft.sport,
    title: draft.title.trim(),
    description: draft.description.trim(),
    rated: true,
    startsAt: at(`${draft.date}T${draft.start}`).toISOString(),
    endsAt: at(`${draft.endDate}T${draft.end}`).toISOString(),
    ...(draft.opens ? { signupOpensAt: at(draft.opens).toISOString() } : {}),
    ...(draft.closes ? { signupClosesAt: at(draft.closes).toISOString() } : {}),
    refundCutoffHours: Number(draft.cutoff),
    divisions: draft.divisions.map((raw) => {
      const d = normalise(raw, draft.sport);
      return {
        ...(d.id ? { id: d.id } : {}),
        name: d.name.trim(),
        discipline: d.discipline,
        genderRule: d.genderRule,
        entryUnit: d.entryUnit,
        birthDateFrom: d.birthDateFrom || null,
        birthDateTo: d.birthDateTo || null,
        levelMin: d.levelMin ? Number(d.levelMin) : null,
        levelMax: d.levelMax ? Number(d.levelMax) : null,
        capacity: Number(d.capacity),
        feeFen: feeFen(d.fee) ?? 0,
      };
    }),
  };
}
