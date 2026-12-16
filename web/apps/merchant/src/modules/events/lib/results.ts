/** Result entry (S5): shapes of `/v1/rankings/manage/**` and the checks made before asking to save. The server decides. */
import type { RosterRow, Sport } from './games';
import { localStamp } from './tournaments';

export type Discipline = 'singles' | 'doubles';
export type Outcome = 'played' | 'walkover' | 'retired';
export type Side = 'a' | 'b';
export type Match = {
  id: string;
  divisionId: string | null;
  discipline: Discipline;
  roundLabel: string;
  playedAt: string;
  outcome: Outcome;
  scores: [number, number][];
  winner: Side;
  status: 'recorded' | 'voided';
  version: number;
  sideA: string[];
  sideB: string[];
  players: Array<{ memberId: string; side: Side; name: string }>;
  revisions: Array<{ version: number; reason: string; createdAt: string; before: { scores?: [number, number][]; winner?: Side } }>;
};
export type Recorded = { changes: Array<{ memberId: string; before: number; delta: number; after: number }> };

export type MatchDraft = {
  divisionId: string;
  roundLabel: string;
  playedAt: string;
  sideA: [string, string];
  sideB: [string, string];
  outcome: Outcome;
  winner: Side | '';
  scores: Array<[string, string]>;
};

export const gamesFor = (sport: Sport) => (sport === 'fencing' ? 1 : 3);

/** Confirmed, consented players of one division: the only people a result can name (W9). */
export function entrants(roster: RosterRow[], divisionId: string): Array<{ memberId: string; name: string }> {
  return roster
    .filter((row) => row.divisionId === divisionId && row.status === 'confirmed')
    .flatMap((row) => row.players ?? [])
    .filter((p) => p.consent === 'accepted' && p.memberId)
    .map((p) => ({ memberId: p.memberId!, name: p.name }));
}

/** Now, kept inside the event: what staff most often mean. */
export function defaultPlayedAt(startsAt: string, endsAt: string, now = new Date()): string {
  const at = Math.min(Math.max(now.getTime(), Date.parse(startsAt)), Date.parse(endsAt), now.getTime());
  return localStamp(new Date(at).toISOString());
}

export const emptyDraft = (divisionId: string, playedAt: string, sport: Sport, roundLabel = ''): MatchDraft => ({
  divisionId,
  roundLabel,
  playedAt,
  sideA: ['', ''],
  sideB: ['', ''],
  outcome: 'played',
  winner: '',
  scores: Array.from({ length: gamesFor(sport) }, () => ['', ''] as [string, string]),
});

export function draftFromMatch(match: Match, sport: Sport): MatchDraft {
  return {
    divisionId: match.divisionId ?? '',
    roundLabel: match.roundLabel,
    playedAt: localStamp(match.playedAt),
    sideA: [match.sideA[0] ?? '', match.sideA[1] ?? ''],
    sideB: [match.sideB[0] ?? '', match.sideB[1] ?? ''],
    outcome: match.outcome,
    winner: match.winner,
    scores: Array.from({ length: gamesFor(sport) }, (_, i) => (match.scores[i] ? [String(match.scores[i]![0]), String(match.scores[i]![1])] : ['', '']) as [string, string]),
  };
}

const filledGames = (draft: MatchDraft) => draft.scores.filter(([a, b]) => a !== '' || b !== '');
const points = (value: string) => /^\d{1,2}$/.test(value) && Number(value) <= 45;

export type MatchProblem = 'sides' | 'score' | 'winner' | 'playedAt';
export function matchProblems(draft: MatchDraft, discipline: Discipline): MatchProblem[] {
  const out: MatchProblem[] = [];
  const size = discipline === 'doubles' ? 2 : 1;
  const players = [...draft.sideA.slice(0, size), ...draft.sideB.slice(0, size)];
  if (players.some((p) => !p) || new Set(players).size !== players.length) out.push('sides');
  const games = filledGames(draft);
  if (draft.outcome !== 'walkover' && (games.some(([a, b]) => !points(a) || !points(b)) || (draft.outcome === 'played' && games.length === 0))) out.push('score');
  if (!draft.winner) out.push('winner');
  if (!draft.playedAt) out.push('playedAt');
  return out;
}

export function matchBody(draft: MatchDraft, discipline: Discipline) {
  const size = discipline === 'doubles' ? 2 : 1;
  return {
    divisionId: draft.divisionId || null,
    discipline,
    roundLabel: draft.roundLabel.trim(),
    playedAt: new Date(`${draft.playedAt}:00+08:00`).toISOString(),
    sideA: draft.sideA.slice(0, size),
    sideB: draft.sideB.slice(0, size),
    outcome: draft.outcome,
    winner: draft.winner as Side,
    scores: draft.outcome === 'walkover' ? [] : filledGames(draft).map(([a, b]) => [Number(a), Number(b)] as [number, number]),
  };
}

/** Flags an impossible score before submitting; mirrors the backend rule, which stays the authority. */
export function oddScore(sport: Sport, outcome: Outcome, winner: Side | '', scores: readonly [number, number][]): boolean {
  if (outcome !== 'played' || !winner || scores.length === 0) return false;
  const sides = scores.map(([a, b]): Side => (a > b ? 'a' : 'b'));
  if (sport === 'fencing') return scores[0]![0] === scores[0]![1] || sides[0] !== winner;
  const game = ([a, b]: [number, number]) => {
    const [high, low] = a > b ? [a, b] : [b, a];
    return high === 21 ? low <= 19 : high > 21 && high < 30 ? high - low === 2 : high === 30 && low >= 28 && low <= 29;
  };
  if (!scores.every(game)) return true;
  if (sides.length === 1) return sides[0] !== winner;
  if (sides.length === 2) return !sides.every((s) => s === winner);
  return sides[0] === sides[1] || sides[2] !== winner;
}

export const scoreText = (scores: readonly [number, number][] | undefined) => (scores ?? []).map(([a, b]) => `${a}:${b}`).join('  ');
