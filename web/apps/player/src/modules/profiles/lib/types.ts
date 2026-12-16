export type Sex = 'male' | 'female' | 'unspecified';
export type Who = 'self' | 'child';
export type MemberStatus = 'active' | 'pending_consent';
export type SportId = 'fencing' | 'badminton';

export type MemberSummary = {
  id: string;
  name: string;
  who: Who;
  age: number;
  sex: Sex;
  status: MemberStatus;
  sport: string | null;
  isMinorUnder14: boolean;
};

export type HouseholdSummary = { id: string; name: string; members: MemberSummary[] };

export type HistoryPoint = { period: string; valueCm?: number; valueKg?: number };

export type Member = {
  id: string;
  householdId: string;
  accountId: string | null;
  name: string;
  who: Who;
  age: number;
  sex: Sex;
  status: MemberStatus;
  dateOfBirth: string;
  sport: string | null;
  body: { h: number | null; wt: number | null; foot: string | null };
  src: Array<{ field: string; label: string; source: string }>;
  hist: { height: HistoryPoint[]; weight: HistoryPoint[]; foot: HistoryPoint[] };
  isMinorUnder14: boolean;
};

export type SportProfileRead = {
  memberId: string;
  sportId: string;
  sportProfile: Record<string, unknown>;
  mod: Array<[string, string]>;
  schemaValid: boolean;
};

export type Grant = {
  id: string;
  memberId: string;
  coachAccountId: string;
  sportId: string;
  tenantId: string;
  expiresAt: string;
  state: string;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNumOrNull = (v: unknown): boolean => v === null || v === undefined || typeof v === 'number';

export function isMemberSummary(v: unknown): v is MemberSummary {
  return (
    isObj(v) &&
    isStr(v.id) &&
    isStr(v.name) &&
    (v.who === 'self' || v.who === 'child') &&
    typeof v.age === 'number' &&
    (v.status === 'active' || v.status === 'pending_consent') &&
    typeof v.isMinorUnder14 === 'boolean'
  );
}

export function isHouseholdList(v: unknown): v is { households: HouseholdSummary[] } {
  return (
    isObj(v) &&
    Array.isArray(v.households) &&
    v.households.every((h) => isObj(h) && isStr(h.id) && isStr(h.name) && Array.isArray(h.members) && h.members.every(isMemberSummary))
  );
}

function isHistory(v: unknown): boolean {
  return Array.isArray(v) && v.every((p) => isObj(p) && isStr(p.period));
}

export function isMember(v: unknown): v is Member {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.householdId) || !isStr(v.name)) return false;
  if (v.who !== 'self' && v.who !== 'child') return false;
  if (v.status !== 'active' && v.status !== 'pending_consent') return false;
  if (typeof v.age !== 'number' || !isStr(v.dateOfBirth)) return false;
  if (!isObj(v.body) || !isNumOrNull(v.body.h) || !isNumOrNull(v.body.wt)) return false;
  if (v.hist !== undefined && (!isObj(v.hist) || !['height', 'weight', 'foot'].every((k) => (v.hist as Record<string, unknown>)[k] === undefined || isHistory((v.hist as Record<string, unknown>)[k])))) return false;
  return true;
}

/** Fill the optional collections so components never branch on undefined. */
export function normalizeMember(m: Member): Member {
  return {
    ...m,
    sex: (['male', 'female', 'unspecified'] as const).includes(m.sex) ? m.sex : 'unspecified',
    sport: m.sport ?? null,
    body: { h: m.body.h ?? null, wt: m.body.wt ?? null, foot: m.body.foot ?? null },
    src: Array.isArray(m.src) ? m.src : [],
    hist: { height: m.hist?.height ?? [], weight: m.hist?.weight ?? [], foot: m.hist?.foot ?? [] },
  };
}

export function isSportProfileRead(v: unknown): v is SportProfileRead {
  return isObj(v) && isStr(v.sportId) && isObj(v.sportProfile) && Array.isArray(v.mod);
}

export function isGrant(v: unknown): v is Grant {
  return isObj(v) && isStr(v.id) && isStr(v.memberId) && isStr(v.expiresAt) && isStr(v.tenantId) && isStr(v.coachAccountId);
}

export function isCreatedHousehold(v: unknown): v is { id: string; name: string } {
  return isObj(v) && isStr(v.id) && isStr(v.name);
}
