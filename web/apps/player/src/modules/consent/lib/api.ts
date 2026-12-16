import { apiRequest } from '@/lib/client-api';
import type { ApiResult } from '@/lib/api-result';
import { fail } from '@/lib/api-result';
import { isUuid } from '@/lib/uuid';
import type { SensitiveCategory } from './types';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export const grantSensitive = (category: SensitiveCategory, key: string): Promise<ApiResult<{ granted: boolean }>> =>
  apiRequest('POST', 'consent/sensitive', { category, memberId: null }, { idempotencyKey: key, guard: (v): v is { granted: boolean } => isObj(v) && v.granted === true });

export const withdrawSensitive = (category: SensitiveCategory, key: string): Promise<ApiResult<{ withdrawn: boolean; purgeDueAt: string }>> =>
  apiRequest('POST', 'consent/withdraw', { category, memberId: null }, { idempotencyKey: key, guard: (v): v is { withdrawn: boolean; purgeDueAt: string } => isObj(v) && v.withdrawn === true && typeof v.purgeDueAt === 'string' });

/** Sends exactly the version taken from the published document list; never a hard-coded one. */
export function guardianConsent(childMemberId: string, version: string, key: string): Promise<ApiResult<{ granted: boolean }>> {
  if (!isUuid(childMemberId)) return Promise.resolve(fail(404, 'NOT_FOUND'));
  return apiRequest(
    'POST',
    'consent/guardian/child',
    { childMemberId, childrenPrivacyVersion: version, acceptances: [{ documentId: 'children_privacy', version }] },
    { idempotencyKey: key, guard: (v): v is { granted: boolean } => isObj(v) && v.granted === true },
  );
}
