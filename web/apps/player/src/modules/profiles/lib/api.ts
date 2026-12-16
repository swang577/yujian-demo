import { apiRequest } from '@/lib/client-api';
import { isUuid } from '@/lib/uuid';
import { fail, type ApiResult } from '@/lib/api-result';
import {
  isCreatedHousehold,
  isGrant,
  isHouseholdList,
  isMember,
  isSportProfileRead,
  normalizeMember,
  type Grant,
  type HouseholdSummary,
  type Member,
  type Sex,
  type SportProfileRead,
} from './types';

/** Module-local typed client for the profiles endpoints (WP0 wrappers do not exist yet). */

function idGate<T>(...ids: string[]): ApiResult<T> | null {
  return ids.every(isUuid) ? null : fail(404, 'NOT_FOUND');
}

export async function listHouseholds(): Promise<ApiResult<HouseholdSummary[]>> {
  const r = await apiRequest('GET', 'profiles/households/mine', undefined, { guard: isHouseholdList });
  return r.ok ? { ...r, data: r.data.households } : r;
}

export function createHousehold(name: string, idempotencyKey: string) {
  return apiRequest('POST', 'profiles/households', { name }, { idempotencyKey, guard: isCreatedHousehold });
}

export type NewMember = { name: string; sex: Sex; dateOfBirth: string; relationship: 'self' | 'child' };

/** Only these four fields are ever sent (brief R19). */
export async function createMember(householdId: string, input: NewMember, idempotencyKey: string): Promise<ApiResult<Member>> {
  const blocked = idGate<Member>(householdId);
  if (blocked) return blocked;
  const body = { name: input.name, sex: input.sex, dateOfBirth: input.dateOfBirth, relationship: input.relationship };
  const r = await apiRequest('POST', `profiles/households/${householdId}/members`, body, { idempotencyKey, guard: isMember });
  return r.ok ? { ...r, data: normalizeMember(r.data) } : r;
}

export async function getMember(memberId: string): Promise<ApiResult<Member>> {
  const blocked = idGate<Member>(memberId);
  if (blocked) return blocked;
  const r = await apiRequest('GET', `profiles/members/${memberId}`, undefined, { guard: isMember });
  return r.ok ? { ...r, data: normalizeMember(r.data) } : r;
}

export async function patchMember(
  memberId: string,
  patch: { name?: string; sex?: Sex; dateOfBirth?: string },
  idempotencyKey: string,
): Promise<ApiResult<Member>> {
  const blocked = idGate<Member>(memberId);
  if (blocked) return blocked;
  const r = await apiRequest('PATCH', `profiles/members/${memberId}`, patch, { idempotencyKey, guard: isMember });
  return r.ok ? { ...r, data: normalizeMember(r.data) } : r;
}

export type BodyInput = { heightCm?: number; weightKg?: number; footLengthCm?: number };

/** `source` is fixed: the player site only records what a guardian typed in. */
export async function saveBody(memberId: string, input: BodyInput, idempotencyKey: string): Promise<ApiResult<Member>> {
  const blocked = idGate<Member>(memberId);
  if (blocked) return blocked;
  const r = await apiRequest('PUT', `profiles/members/${memberId}/body`, { ...input, source: 'guardian_entered' }, { idempotencyKey, guard: isMember });
  return r.ok ? { ...r, data: normalizeMember(r.data) } : r;
}

export function getSportProfile(memberId: string, sportId: string): Promise<ApiResult<SportProfileRead>> {
  return Promise.resolve(idGate<SportProfileRead>(memberId)) .then((g) => g ?? undefined).then((g) => g ?? apiRequest('GET', `profiles/members/${memberId}/sports/${sportId}`, undefined, { guard: isSportProfileRead }));
}

export async function saveSportProfile(memberId: string, sportId: string, profile: Record<string, unknown>, idempotencyKey: string): Promise<ApiResult<Member>> {
  const blocked = idGate<Member>(memberId);
  if (blocked) return blocked;
  const r = await apiRequest('PUT', `profiles/members/${memberId}/sports/${sportId}`, profile, { idempotencyKey, guard: isMember });
  return r.ok ? { ...r, data: normalizeMember(r.data) } : r;
}

export type NewGrant = { memberId: string; sportId: string; tenantId: string; coachAccountId: string; expiresAt: string };

export function createGrant(input: NewGrant, idempotencyKey: string): Promise<ApiResult<Grant>> {
  return Promise.resolve(idGate<Grant>(input.memberId, input.tenantId, input.coachAccountId)).then((g) => g ?? apiRequest('POST', 'profiles/grants', input, { idempotencyKey, guard: isGrant }));
}

export function revokeGrant(grantId: string, idempotencyKey: string): Promise<ApiResult<null>> {
  return Promise.resolve(idGate<null>(grantId)).then((g) => g ?? apiRequest<null>('DELETE', `profiles/grants/${grantId}`, undefined, { idempotencyKey }));
}
