import { z } from 'zod';

const occurredAt = z.iso.datetime();
const refType = z.enum(['court_booking', 'lesson_booking']);

export const bookingForfeitWaivedSchema = z
  .object({
    refType,
    bookingId: z.uuid(),
    tenantId: z.uuid(),
    buyerUserId: z.uuid().nullable(),
    payMethod: z.enum(['online', 'package', 'member_card']),
    occurredAt,
  })
  .strict();

export const bookingNoShowRecordedSchema = z
  .object({
    noShowId: z.uuid(),
    refType,
    bookingId: z.uuid(),
    tenantId: z.uuid(),
    buyerUserId: z.uuid(),
    occurredAt,
  })
  .strict();

export const bookingSuspendedSchema = z
  .object({
    suspensionId: z.uuid(),
    tenantId: z.uuid(),
    userId: z.uuid(),
    endsAt: occurredAt,
    occurredAt,
  })
  .strict();
