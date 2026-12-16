/** Shapes of `GET /v1/rankings/**` (backend `rankings.boards.ts`). The client computes no rating. */
import type { ClubSport } from '@/modules/clubs/lib/types';

export const AGE_GROUPS = ['u10', 'u12', 'u14', 'u16', 'u18', 'adult', 'masters'] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number];
export type Discipline = 'singles' | 'doubles';

export type BoardRow = {
  rank: number;
  code: string;
  name: string;
  club: string | null;
  cityName: string | null;
  rating: number;
  matches: number;
  wins: number;
  delta30d: number;
};
export type Board = { items: BoardRow[]; nextCursor: string | null; updatedAt: string | null };

export type ResultMatch = {
  id: string;
  divisionId: string | null;
  discipline: Discipline;
  roundLabel: string;
  playedAt: string;
  outcome: 'played' | 'walkover' | 'retired';
  scores: [number, number][];
  winner: 'a' | 'b';
  sideA: string[];
  sideB: string[];
};
export type EventResultsData = {
  matches: ResultMatch[];
  placements: Array<{ divisionId: string; divisionName: string; placement: number; names: string[] }>;
};

export type MemberRatings = {
  memberId: string;
  minor: boolean;
  listing: { mode: 'default' | 'named' | 'anonymous'; code: string; publicName: string };
  ratings: Array<{
    sportId: ClubSport;
    discipline: Discipline;
    rating: number;
    matches: number;
    wins: number;
    provisional: boolean;
    rank: number | null;
    changes: Array<{ matchId: string; eventId: string; eventTitle: string; playedAt: string; delta: number; rating: number; won: boolean }>;
  }>;
};

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
export const isBoard = (v: unknown): v is Board =>
  record(v) && Array.isArray(v.items) && v.items.every((i) => record(i) && typeof i.rank === 'number' && typeof i.name === 'string');
export const isEventResults = (v: unknown): v is EventResultsData => record(v) && Array.isArray(v.matches) && Array.isArray(v.placements);
export const isMemberRatings = (v: unknown): v is MemberRatings => record(v) && record(v.listing) && Array.isArray(v.ratings);
