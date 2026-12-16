import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const lessonBookedSchema = z
  .object({
    lessonBookingId: z.uuid(),
    tenantId: z.uuid(),
    coachProfileId: z.uuid(),
    buyerUserId: z.uuid().nullable(),
    lessonType: z.enum(['trial', 'private']),
    slotIds: z.array(z.uuid()).min(1),
    orderId: z.uuid().nullable(),
    payMethod: z.enum(['online', 'package', 'member_card']).optional(),
    startAt: occurredAt.optional(),
  })
  .strict();

export const lessonCancelledSchema = z
  .object({
    lessonBookingId: z.uuid(),
    tenantId: z.uuid(),
    reason: z.string().min(1),
    buyerUserId: z.uuid().nullable().optional(),
    startAt: occurredAt.optional(),
    payMethod: z.enum(['online', 'package', 'member_card']).optional(),
    forfeited: z.boolean().optional(),
  })
  .strict();

export const lessonCheckedInSchema = z
  .object({
    lessonBookingId: z.uuid(),
    tenantId: z.uuid(),
    coachProfileId: z.uuid(),
    checkedInAt: occurredAt,
  })
  .strict();

export const lessonChangedSchema = z
  .object({
    lessonBookingId: z.uuid(),
    tenantId: z.uuid(),
    coachProfileId: z.uuid(),
    buyerUserId: z.uuid().nullable(),
    previousStartAt: occurredAt,
    previousEndAt: occurredAt,
    startAt: occurredAt,
    endAt: occurredAt,
    changedBy: z.enum(['member', 'staff']),
    occurredAt,
  })
  .strict();
