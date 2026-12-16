import { z } from 'zod';

const occurredAt = z.iso.datetime();

// `changeId` groups one venue action, so a member in several affected sessions hears about it once.
const sessionEvent = {
  sessionId: z.uuid(),
  tenantId: z.uuid(),
  changeId: z.uuid(),
  enrollmentIds: z.array(z.uuid()),
  occurredAt,
};

export const classSessionCancelledSchema = z.object(sessionEvent).strict();

export const classSessionChangedSchema = z.object(sessionEvent).strict();

export const classMakeupCancelledSchema = z
  .object({ enrollmentId: z.uuid(), sessionId: z.uuid(), memberId: z.uuid(), tenantId: z.uuid(), occurredAt })
  .strict();
