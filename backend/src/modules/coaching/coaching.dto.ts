import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const localTimeSchema = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/);
const localDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const weaponsSchema = z.array(z.enum(['foil', 'epee', 'sabre'])).max(3);
const multiplesSchema = z.array(z.number().int().min(1).max(12)).min(1).max(8);

export const createCoachSchema = z
  .object({
    staffMembershipId: z.uuid(),
    sportId: z.string().trim().min(1).max(40),
    credential: z.string().trim().min(1).max(120),
    yearsExperience: z.number().int().min(0).max(80),
    hourlyRateFen: z.number().int().positive().max(10_000_000),
    districtLabel: z.string().trim().min(1).max(40),
    bio: z.string().trim().max(2000).nullable().optional(),
    ratingDisplay: z.number().min(0).max(99).nullable().optional(),
    allowedSlotMultiples: multiplesSchema.optional(),
    weapons: weaponsSchema.optional(),
  })
  .strict();

export const patchCoachSchema = z
  .object({
    sportId: z.string().trim().min(1).max(40).optional(),
    credential: z.string().trim().min(1).max(120).optional(),
    yearsExperience: z.number().int().min(0).max(80).optional(),
    hourlyRateFen: z.number().int().positive().max(10_000_000).optional(),
    districtLabel: z.string().trim().min(1).max(40).optional(),
    bio: z.string().trim().max(2000).nullable().optional(),
    ratingDisplay: z.number().min(0).max(99).nullable().optional(),
    allowedSlotMultiples: multiplesSchema.optional(),
    weapons: weaponsSchema.optional(),
    status: z.enum(['active', 'inactive']).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);

export const availabilitySchema = z
  .object({
    locationId: z.uuid(),
    slotMinutes: z.union([z.literal(30), z.literal(45), z.literal(60), z.literal(90)]).optional(),
    rules: z
      .array(
        z
          .object({
            dayOfWeek: z.number().int().min(0).max(6),
            startLocalTime: localTimeSchema,
            endLocalTime: localTimeSchema,
            effectiveFrom: localDateSchema,
            effectiveTo: localDateSchema.nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(70),
    exceptions: z
      .array(
        z
          .object({
            localDate: localDateSchema,
            closed: z.boolean(),
            startLocalTime: localTimeSchema.nullable().optional(),
            endLocalTime: localTimeSchema.nullable().optional(),
            reason: z.string().trim().max(200).optional(),
          })
          .strict(),
      )
      .max(60)
      .optional(),
  })
  .strict();

export const createLessonHoldSchema = z
  .object({
    coachProfileId: z.uuid(),
    lessonType: z.string().trim().min(1).max(32),
    slotIds: z.array(z.uuid()).min(1).max(12),
    slotMultiple: z.number().int().min(1).max(12),
    memberId: z.uuid().optional(),
  })
  .strict();

export const lessonQuoteSchema = z
  .object({
    coachProfileId: z.uuid(),
    lessonType: z.string().trim().min(1).max(32),
    slotIds: z.array(z.uuid()).min(1).max(12),
    memberId: z.uuid().optional(),
  })
  .strict();

export const createLessonBookingSchema = lessonQuoteSchema
  .extend({
    payMethod: z.enum(['package', 'member_card']),
    expectedTotalFen: z.number().int().min(0).optional(),
  })
  .strict();

export const checkInSchema = z
  .object({
    token: z.string().min(1).max(2000).optional(),
  })
  .strict();

export const overrideSchema = z
  .object({
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const myLessonBookingSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  coachProfileId: z.uuid(),
  coachName: z.string().nullable(),
  locationId: z.uuid().nullable(),
  locationName: z.string().nullable(),
  buyerUserId: z.uuid().nullable(),
  memberId: z.uuid().nullable(),
  lessonType: z.enum(['trial', 'private']),
  orderId: z.uuid().nullable(),
  slotIds: z.array(z.uuid()),
  status: z.enum(['confirmed', 'checked_in', 'cancelled']),
  startAt: z.iso.datetime().nullable(),
  endAt: z.iso.datetime().nullable(),
  payMethod: z.enum(['online', 'package', 'member_card']),
  channel: z.enum(['app', 'desk']),
  totalFen: z.number().int(),
  cancelCutoffHours: z.number().int(),
  freeCancelUntil: z.iso.datetime().nullable(),
  forfeitedAt: z.iso.datetime().nullable(),
  waivedAt: z.iso.datetime().nullable(),
  checkedInAt: z.iso.datetime().nullable(),
  checkInOverride: z.boolean(),
  checkInOverrideReason: z.string().nullable(),
});

export const myLessonBookingListSchema = z.object({ items: z.array(myLessonBookingSchema), nextCursor: z.string().nullable() });

export class CreateCoachDto extends createZodDto(createCoachSchema) {}
export class PatchCoachDto extends createZodDto(patchCoachSchema) {}
export class AvailabilityDto extends createZodDto(availabilitySchema) {}
export class CreateLessonHoldDto extends createZodDto(createLessonHoldSchema) {}
export class LessonQuoteDto extends createZodDto(lessonQuoteSchema) {}
export class CreateLessonBookingDto extends createZodDto(createLessonBookingSchema) {}
export class CheckInDto extends createZodDto(checkInSchema) {}
export class OverrideDto extends createZodDto(overrideSchema) {}
