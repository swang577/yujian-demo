export const START_RATING = 1000;
export const PROVISIONAL_MATCHES = 10;
export const BOARD_MIN_MATCHES = 3;
export const RECORD_WINDOW_DAYS = 14;
export const CORRECTION_WINDOW_DAYS = 90;
export const RECORD_LIMIT = 300;
export const BOARD_READ_LIMIT = 120;
export const DAY_MS = 24 * 60 * 60 * 1000;

export type Side = 'a' | 'b';
export type Outcome = 'played' | 'walkover' | 'retired';
export type Discipline = 'singles' | 'doubles';
export type ListingMode = 'default' | 'named' | 'anonymous';
export const AGE_GROUPS = ['u10', 'u12', 'u14', 'u16', 'u18', 'adult', 'masters'] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number];

/** Ages counted by calendar year, inclusive: `u12` is 10 and 11. */
export const AGE_BANDS: Record<AgeGroup, [number, number]> = {
  u10: [0, 9],
  u12: [10, 11],
  u14: [12, 13],
  u16: [14, 15],
  u18: [16, 17],
  adult: [18, 39],
  masters: [40, 200],
};

/** Two decimals, as stored; every step rounds the same way so a replay reproduces it exactly. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function expectedScore(own: number, opponent: number): number {
  return 1 / (1 + 10 ** ((opponent - own) / 400));
}

export interface Standing {
  rating: number;
  matches: number;
  wins: number;
}

export interface Change {
  memberId: string;
  before: number;
  delta: number;
  after: number;
  k: number;
}

/**
 * One counted match. A side is rated as the average of its players; each player moves by their own K. Updates the
 * standings in place and returns what changed.
 */
export function applyMatch(
  standings: Map<string, Standing>,
  players: readonly { memberId: string; side: Side }[],
  winner: Side,
): Change[] {
  const of = (memberId: string) => standings.get(memberId) ?? { rating: START_RATING, matches: 0, wins: 0 };
  const average = (side: Side) => {
    const own = players.filter((player) => player.side === side);
    return own.reduce((sum, player) => sum + of(player.memberId).rating, 0) / own.length;
  };
  const sides = { a: average('a'), b: average('b') };
  const changes = players.map((player) => {
    const standing = of(player.memberId);
    const k = standing.matches < PROVISIONAL_MATCHES ? 40 : 20;
    const score = player.side === winner ? 1 : 0;
    const other = player.side === 'a' ? 'b' : 'a';
    const delta = round2(k * (score - expectedScore(sides[player.side], sides[other])));
    return { memberId: player.memberId, before: standing.rating, delta, after: round2(standing.rating + delta), k, score };
  });
  for (const change of changes) {
    const standing = of(change.memberId);
    standings.set(change.memberId, { rating: change.after, matches: standing.matches + 1, wins: standing.wins + change.score });
  }
  return changes.map((change) => ({
    memberId: change.memberId,
    before: change.before,
    delta: change.delta,
    after: change.after,
    k: change.k,
  }));
}

/** A badminton game is to 21, two points clear, capped at 30. */
function badmintonGame(a: number, b: number): boolean {
  const [high, low] = a > b ? [a, b] : [b, a];
  if (high === 21) return low <= 19;
  if (high > 21 && high < 30) return high - low === 2;
  return high === 30 && (low === 29 || low === 28);
}

/** Whether these scores are a possible result with this winner. */
export function validScore(sportId: string, outcome: Outcome, winner: Side, scores: readonly (readonly [number, number])[]): boolean {
  if (outcome === 'walkover') return scores.length === 0;
  const limit = sportId === 'fencing' ? 45 : 30;
  const games = sportId === 'fencing' ? 1 : 3;
  if (scores.length > games || scores.some((game) => game.some((points) => points < 0 || points > limit))) return false;
  // A retirement may stop anywhere.
  if (outcome === 'retired') return true;
  if (scores.length === 0) return false;
  if (sportId === 'fencing') {
    const [a, b] = scores[0] as readonly [number, number];
    return a !== b && (a > b ? 'a' : 'b') === winner;
  }
  if (!scores.every(([a, b]) => badmintonGame(a, b))) return false;
  const winners = scores.map(([a, b]): Side => (a > b ? 'a' : 'b'));
  if (winners.length === 1) return winners[0] === winner;
  if (winners.length === 2) return winners.every((side) => side === winner);
  // Three games are only played after one each.
  return winners[0] !== winners[1] && winners[2] === winner;
}

const COMPOUND_SURNAMES = ['欧阳', '司马', '上官', '诸葛', '东方', '皇甫', '尉迟', '公孙', '令狐', '长孙', '慕容', '司徒', '夏侯', '轩辕'];

export function surnameOf(name: string): string {
  const trimmed = name.trim();
  return COMPOUND_SURNAMES.find((surname) => trimmed.startsWith(surname)) ?? [...trimmed][0] ?? '';
}

export interface ListedPerson {
  name: string | null;
  /** Null when unknown, which is treated like a minor. */
  age: number | null;
  mode: ListingMode;
  code: string;
}

/**
 * R13, the only way a player's name reaches the public: a minor is anonymous unless the guardian chose `named`, and
 * then only the surname shows; an adult shows their display name unless they chose anonymous.
 */
export function publicName(person: ListedPerson): string {
  const anonymous = `匿名选手 #${person.code}`;
  if (!person.name?.trim() || person.mode === 'anonymous') return anonymous;
  if (person.age === null || person.age < 18) return person.mode === 'named' ? `${surnameOf(person.name)}同学` : anonymous;
  return person.name;
}
