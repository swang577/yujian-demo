/** Shapes of `GET /v1/events/**` (backend `events.service.ts`, stages S2 and S3: free games and tournaments). */
import type { ClubSport } from '@/modules/clubs/lib/types';

export type SignupState = 'not_open' | 'open' | 'closed';
export type EntryStatus = 'invited' | 'pending_payment' | 'confirmed' | 'waitlisted' | 'offered' | 'cancelled';
export type Discipline = 'singles' | 'doubles';
export type GenderRule = 'open' | 'men' | 'women' | 'mixed';
export type Host = { club: { tenantId: string; name: string }; venue: { id: string; name: string; addressLine?: string } };

export type EventKind = 'game' | 'tournament';
export type GameItem = Host & {
  id: string;
  kind?: EventKind;
  sportId: ClubSport;
  title: string;
  startsAt: string;
  endsAt: string;
  signupState: SignupState;
  disciplines: Discipline[];
  levelMin: number | null;
  levelMax: number | null;
  capacity: number;
  takenCount: number;
  minFeeFen?: number;
};
export type GameList = { items: GameItem[]; nextCursor: string | null };

export type Division = {
  id: string;
  name: string;
  discipline: Discipline;
  genderRule: GenderRule;
  entryUnit?: 'person' | 'pair';
  feeFen?: number;
  birthDateFrom: string | null;
  birthDateTo: string | null;
  levelMin: number | null;
  levelMax: number | null;
  capacity: number;
  takenCount: number;
  waitlistCount: number;
};
/** What a paid signup carries (stage S4); amounts are server integer fen. */
export type EntryMoney = {
  registrationId?: string;
  feeFen?: number;
  refundStatus?: 'none' | 'requested' | 'done';
  paymentDue?: boolean;
  orderId?: string | null;
  expiresAt?: string | null;
  /** What cancelling now would return. */
  refundOnCancel?: number;
};
export type DetailEntry = EntryMoney & {
  entryId: string;
  divisionId: string;
  memberId: string;
  status: EntryStatus;
  queuePosition: number | null;
  canAccept?: boolean;
  canCancel?: boolean;
};
export type GameDetail = Partial<Host> & {
  id: string;
  kind?: EventKind;
  signupOpensAt?: string;
  signupClosesAt?: string;
  rated?: boolean;
  refundCutoffHours?: number;
  sportId: ClubSport;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  status: 'draft' | 'published' | 'completed' | 'cancelled';
  creatorType: 'player' | 'club';
  signupState: SignupState;
  divisions: Division[];
  isHost: boolean;
  myEntries: DetailEntry[];
  participants?: Array<{ divisionId: string; name: string; partnerName?: string }>;
};

export type MyEntry = EntryMoney & {
  entryId: string;
  memberId: string;
  status: EntryStatus;
  cancelReason: string | null;
  queuePosition: number | null;
  canCancel: boolean;
  canAccept?: boolean;
  divisionName?: string;
  players?: Array<{ position: number; consent: 'accepted' | 'pending'; mine: boolean; name: string | null }>;
  event: Partial<Host> & { kind?: EventKind; id: string; title: string; startsAt: string; endsAt: string; status: GameDetail['status']; hidden: boolean };
};
export type HostedGame = Partial<Host> & {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  status: GameDetail['status'];
  hidden: boolean;
  capacity: number;
  takenCount: number;
};
export type MySignups = { items: MyEntry[]; hosted: HostedGame[] };

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const list = (v: unknown, each: (item: Record<string, unknown>) => boolean) => Array.isArray(v) && v.every((i) => record(i) && each(i));
const str = (v: unknown) => typeof v === 'string';

export const isGameList = (v: unknown): v is GameList =>
  record(v) && list(v.items, (i) => str(i.id) && str(i.startsAt) && Array.isArray(i.disciplines) && record(i.venue));
export const isGameDetail = (v: unknown): v is GameDetail =>
  record(v) && str(v.id) && str(v.startsAt) && list(v.divisions, (d) => str(d.id) && typeof d.capacity === 'number') && Array.isArray(v.myEntries);
export const isMySignups = (v: unknown): v is MySignups =>
  record(v) && list(v.items, (i) => str(i.entryId) && record(i.event)) && list(v.hosted, (h) => str(h.id));

export type Verdict = { memberId: string; eligible: boolean; code: string | null; category: string | null };
export type Eligibility = { divisions: Array<{ divisionId: string; members: Verdict[] }> };
export type InvitePreview = {
  expiresAt: string | null;
  inviter: string;
  event: Partial<Host> & { id: string; title: string; kind: EventKind; sportId: ClubSport; startsAt: string; endsAt: string; signupState: SignupState };
  division: Division;
  members: Verdict[];
};
export type RegisterResult = {
  registrationId?: string;
  totalFen?: number;
  paymentRequired?: boolean;
  holdExpiresAt?: string | null;
  entries: Array<{ id: string; divisionId: string; memberId: string; status: EntryStatus; queuePosition: number | null }>;
  invites: Array<{ entryId: string; code: string; expiresAt: string | null }>;
};

export const isEligibility = (v: unknown): v is Eligibility => record(v) && list(v.divisions, (d) => str(d.divisionId) && Array.isArray(d.members));
export const isInvitePreview = (v: unknown): v is InvitePreview =>
  record(v) && record(v.event) && str(v.event.id) && record(v.division) && Array.isArray(v.members);
