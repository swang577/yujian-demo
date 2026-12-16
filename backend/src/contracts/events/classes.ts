import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const classSessionPublishedSchema = z
  .object({
    sessionId: z.uuid(),
    tenantId: z.uuid(),
    templateId: z.uuid(),
    startsAt: occurredAt,
  })
  .strict();

export const classEnrollmentCreatedSchema = z
  .object({
    enrollmentId: z.uuid(),
    sessionId: z.uuid(),
    memberId: z.uuid(),
    tenantId: z.uuid(),
  })
  .strict();

export const attendanceCheckedInSchema = z
  .object({
    memberId: z.uuid(),
    sessionId: z.uuid(),
    tenantId: z.uuid(),
    attendanceId: z.uuid(),
    checkedInAt: occurredAt,
  })
  .strict();

export const attendanceMissedSchema = z
  .object({
    memberId: z.uuid(),
    sessionId: z.uuid(),
    tenantId: z.uuid(),
    occurredAt,
  })
  .strict();
