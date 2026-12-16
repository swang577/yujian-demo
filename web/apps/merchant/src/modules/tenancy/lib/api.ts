import { bff, request } from '@/lib/bff-client';
import type { AcceptResult, InviteResult, Role, StaffRow } from './types';

export const tenancyApi = {
  invite: (tenantId: string, body: { phone: string; role: Role }, key: string) =>
    bff<InviteResult>('POST', `tenants/${tenantId}/staff/invitations`, { body, idempotencyKey: key }),
  patchStaff: (tenantId: string, membershipId: string, body: { role?: Role; status?: 'active' | 'inactive' }, key: string) =>
    bff<StaffRow>('PATCH', `tenants/${tenantId}/staff/${membershipId}`, { body, idempotencyKey: key }),
  accept: (invitationId: string, key: string) =>
    request<AcceptResult>('POST', '/api/staff/accept', { body: { invitationId }, idempotencyKey: key }),
  selectTenant: (tenantId: string) => request<{ ok: true }>('POST', '/api/tenant/select', { body: { tenantId } }),
};
