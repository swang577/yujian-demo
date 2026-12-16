import { bff } from '@/lib/bff-client';
import type { ClassSession, ClassTemplate, MemberPackage, Roster } from './types';

export type TemplateBody = {
  name: string;
  sportId: string;
  coachProfileId: string;
  locationId: string;
  capacity: number;
  levelLabel: string;
  description?: string;
  rrule?: string;
  startLocalTime?: string;
  durationMinutes?: number;
  effectiveFrom?: string;
  /** fencing only */
  weapon?: string;
};

export const classesApi = {
  createTemplate: (body: TemplateBody, key: string) => bff<{ id: string }>('POST', 'classes/templates', { body, idempotencyKey: key }),
  patchTemplate: (id: string, body: { name?: string; capacity?: number; levelLabel?: string; description?: string; status?: 'active' | 'archived'; weapon?: string | null }, key: string) =>
    bff<{ id: string }>('PATCH', `classes/templates/${id}`, { body, idempotencyKey: key }),
  roster: (sessionId: string) => bff<Roster>('GET', `classes/sessions/${sessionId}/roster`),
  checkIn: (sessionId: string, memberId: string, key: string) =>
    bff<{ id: string }>('POST', `classes/sessions/${sessionId}/attendance/check-in`, { body: { memberId }, idempotencyKey: key }),
  override: (sessionId: string, memberId: string, reason: string, key: string) =>
    bff<{ id: string }>('POST', `classes/sessions/${sessionId}/attendance/check-in/override`, { body: { memberId, reason }, idempotencyKey: key }),
  sessions: (tenantId: string, from: string, to: string) => bff<{ sessions: ClassSession[] }>('GET', `classes/sessions?tenantId=${tenantId}&from=${from}&to=${to}`),
  templates: (tenantId: string) => bff<{ templates: ClassTemplate[] }>('GET', `classes/tenants/${tenantId}/templates`),
  cancelSession: (id: string, reason: string, key: string) => bff<unknown>('POST', `classes/sessions/${id}/cancel`, { body: { reason }, idempotencyKey: key }),
  rescheduleSession: (id: string, body: { startsAt: string; endsAt: string }, key: string) =>
    bff<unknown>('POST', `classes/sessions/${id}/reschedule`, { body, idempotencyKey: key }),
  leave: (sessionId: string, memberId: string, reason: string, key: string) =>
    bff<unknown>('POST', `classes/sessions/${sessionId}/leave`, { body: { memberId, reason }, idempotencyKey: key }),
  makeup: (enrollmentId: string, sessionId: string, key: string) =>
    bff<unknown>('POST', `classes/leaves/${enrollmentId}/make-up`, { body: { sessionId }, idempotencyKey: key }),
  balances: (memberId: string) => bff<{ packages: MemberPackage[] }>('GET', `packages/members/${memberId}/balances`),
  adjust: (memberPackageId: string, body: { sessionDelta: number; reasonCode: string; reasonText: string }, key: string) =>
    bff<{ sessionBalance: number }>('POST', `packages/member-packages/${memberPackageId}/adjustments`, { body, idempotencyKey: key }),
};
