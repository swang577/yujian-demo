import type { HouseholdSummary, MemberSummary } from './types';

/**
 * Active member: the cookie value if it names a member of the caller's households, else the
 * member whose account is the caller (`who: self`), else the first active one, else the first.
 * `selfMemberId` is optional: the household summary has no accountId, so `who === 'self'` stands in.
 */
export function activeMemberFrom(cookie: string | undefined, households: HouseholdSummary[], _userId?: string): string | null {
  const all: MemberSummary[] = households.flatMap((h) => h.members);
  if (all.length === 0) return null;
  if (cookie && all.some((m) => m.id === cookie)) return cookie;
  return (all.find((m) => m.who === 'self' && m.status === 'active') ?? all.find((m) => m.status === 'active') ?? all[0]).id;
}
