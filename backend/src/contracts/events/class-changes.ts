import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const classLeaveRecordedSchema = z
  .object({
    enrollmentId: z.uuid(),
    sessionId: z.uuid(),
    memberId: z.uuid(),
    tenantId: z.uuid(),
    occurredAt,
  })
  .strict();

export const classMakeupEnrolledSchema = z
  .object({
    enrollmentId: z.uuid(),
    leaveEnrollmentId: z.uuid(),
    sessionId: z.uuid(),
    memberId: z.uuid(),
    tenantId: z.uuid(),
    occurredAt,
  })
  .strict();
