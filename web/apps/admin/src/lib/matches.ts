/** Shapes of `GET /v1/admin/rankings/matches` (backend `rankings.service.ts`). */
export type AdminMatch = {
  id: string;
  eventId: string;
  tenantId: string;
  divisionId: string | null;
  sportId: string;
  discipline: 'singles' | 'doubles';
  roundLabel: string;
  playedAt: string;
  outcome: 'played' | 'walkover' | 'retired';
  scores: [number, number][];
  winner: 'a' | 'b';
  status: 'recorded' | 'voided';
  version: number;
  sideA: string[];
  sideB: string[];
  players: Array<{ memberId: string; side: 'a' | 'b'; name: string }>;
};
export type AdminMatchList = { items: AdminMatch[] };

export const scoreText = (scores: AdminMatch['scores']) => scores.map(([a, b]) => `${a}:${b}`).join(' ');

/** Admin screens show masked names: the first character only. */
export const maskName = (name: string) => (name ? `${[...name][0]}*` : '—');

export function matchSides(match: AdminMatch): string {
  const side = (s: 'a' | 'b') => match.players.filter((p) => p.side === s).map((p) => maskName(p.name)).join(' / ');
  return `A ${side('a')} vs B ${side('b')}`;
}

/** What the correction form starts from and sends back unchanged. */
export const matchContext = (match: AdminMatch): Record<string, string> => ({
  matchId: match.id,
  version: String(match.version),
  divisionId: match.divisionId ?? '',
  discipline: match.discipline,
  playedAt: match.playedAt,
  sideA: match.sideA.join(','),
  sideB: match.sideB.join(','),
  outcome: match.outcome,
  winner: match.winner,
  scores: scoreText(match.scores),
  roundLabel: match.roundLabel,
  name: matchSides(match),
});

export const MATCH_PAGE = 20;
export function matchesQuery(params: { eventId?: string; offset?: string }) {
  const id = params.eventId?.trim() ?? '';
  const eventId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : '';
  const offset = Math.min(10_000, Math.max(0, Math.floor(Number(params.offset)) || 0));
  const query = new URLSearchParams({ limit: String(MATCH_PAGE), ...(eventId ? { eventId } : {}), ...(offset ? { offset: String(offset) } : {}) });
  return { eventId, offset, query: query.toString() };
}
