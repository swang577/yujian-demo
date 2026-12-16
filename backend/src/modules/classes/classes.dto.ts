import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const localTimeSchema = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/);
const localDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const weaponSchema = z.enum(['foil', 'epee', 'sabre']);

function scheduleComplete(value: { rrule?: string; startLocalTime?: string; durationMinutes?: number }): boolean {
  const present = [value.rrule, value.startLocalTime, value.durationMinutes].filter((part) => part !== undefined).length;
  return present === 0 || present === 3;
}

export const createTemplateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    sportId: z.string().trim().min(1).max(40),
    coachProfileId: z.uuid(),
    locationId: z.uuid(),
    capacity: z.number().int().min(1).max(500),
    levelLabel: z.string().trim().min(1).max(40),
    description: z.string().trim().max(4000).optional(),
    rrule: z.string().trim().min(1).max(300).optional(),
    startLocalTime: localTimeSchema.optional(),
    durationMinutes: z.number().int().min(15).max(360).optional(),
    effectiveFrom: localDateSchema.optional(),
    weapon: weaponSchema.optional(),
  })
  .strict()
  .refine(scheduleComplete);

export const patchTemplateSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    sportId: z.string().trim().min(1).max(40).optional(),
    coachProfileId: z.uuid().optional(),
    locationId: z.uuid().optional(),
    capacity: z.number().int().min(1).max(500).optional(),
    levelLabel: z.string().trim().min(1).max(40).optional(),
    description: z.string().trim().max(4000).optional(),
    rrule: z.string().trim().min(1).max(300).optional(),
    startLocalTime: localTimeSchema.optional(),
    durationMinutes: z.number().int().min(15).max(360).optional(),
    effectiveFrom: localDateSchema.optional(),
    status: z.enum(['active', 'archived']).optional(),
    weapon: weaponSchema.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0)
  .refine((value) => {
    const schedule = [value.rrule, value.startLocalTime, value.durationMinutes, value.effectiveFrom].some((part) => part !== undefined);
    if (!schedule) return true;
    return value.rrule !== undefined && value.startLocalTime !== undefined && value.durationMinutes !== undefined;
  });

export const enrollSessionSchema = z
  .object({
    memberId: z.uuid(),
    mode: z.literal('single_session'),
  })
  .strict();

export const enrollTermSchema = z
  .object({
    memberId: z.uuid(),
    anchorSessionId: z.uuid(),
  })
  .strict();

export const staffCheckInSchema = z
  .object({
    memberId: z.uuid(),
  })
  .strict();

export const overrideCheckInSchema = z
  .object({
    memberId: z.uuid(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const qrCheckInSchema = z
  .object({
    token: z.string().min(1).max(2000),
  })
  .strict();

export const leaveSchema = z
  .object({
    memberId: z.uuid(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const makeupSchema = z
  .object({
    sessionId: z.uuid(),
  })
  .strict();

export const cancelSessionSchema = z.object({ reason: z.string().trim().min(1).max(200) }).strict();

export const rescheduleSessionSchema = z.object({ startsAt: z.iso.datetime(), endsAt: z.iso.datetime() }).strict();

export const myEnrollmentSchema = z.object({
  enrollmentId: z.uuid(),
  tenantId: z.uuid(),
  sessionId: z.uuid(),
  templateId: z.uuid(),
  memberId: z.uuid(),
  memberName: z.string(),
  className: z.string(),
  sportId: z.string(),
  locationId: z.uuid(),
  locationName: z.string().nullable(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  sessionStatus: z.enum(['scheduled', 'cancelled']),
  status: z.enum(['enrolled', 'cancelled']),
  mode: z.enum(['single_session', 'term']),
  checkedInAt: z.iso.datetime().nullable(),
  leaveAt: z.iso.datetime().nullable(),
  /** Null unless this enrolment is a leave. */
  makeup: z
    .object({
      status: z.enum(['available', 'arranged']),
      enrollmentId: z.uuid().nullable(),
      sessionId: z.uuid().nullable(),
      startsAt: z.iso.datetime().nullable(),
    })
    .nullable(),
  /** Set when this enrolment is itself the make-up for a leave. */
  makeupForEnrollmentId: z.uuid().nullable(),
});

export const myEnrollmentListSchema = z.object({ items: z.array(myEnrollmentSchema), nextCursor: z.string().nullable() });

export class CancelSessionDto extends createZodDto(cancelSessionSchema) {}
export class RescheduleSessionDto extends createZodDto(rescheduleSessionSchema) {}
export class LeaveDto extends createZodDto(leaveSchema) {}
export class MakeupDto extends createZodDto(makeupSchema) {}
export class CreateTemplateDto extends createZodDto(createTemplateSchema) {}
export class PatchTemplateDto extends createZodDto(patchTemplateSchema) {}
export class EnrollSessionDto extends createZodDto(enrollSessionSchema) {}
export class EnrollTermDto extends createZodDto(enrollTermSchema) {}
export class StaffCheckInDto extends createZodDto(staffCheckInSchema) {}
export class OverrideCheckInDto extends createZodDto(overrideCheckInSchema) {}
export class QrCheckInDto extends createZodDto(qrCheckInSchema) {}

export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;
export type PatchTemplateInput = z.infer<typeof patchTemplateSchema>;
