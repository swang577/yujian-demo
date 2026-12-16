import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const bookingConfirmedSchema = z
  .object({
    bookingId: z.uuid(),
    tenantId: z.uuid(),
    buyerUserId: z.uuid().nullable(),
    orderId: z.uuid().nullable(),
    payMethod: z.enum(['online', 'package', 'member_card']).optional(),
    locationId: z.uuid(),
    resourceId: z.uuid(),
    slotIds: z.array(z.uuid()).min(1),
    startAt: occurredAt,
    endAt: occurredAt,
    sportId: z.string().min(1),
    occurredAt,
  })
  .strict();

export const bookingCancelledSchema = z
  .object({
    bookingId: z.uuid(),
    tenantId: z.uuid(),
    reason: z.string().min(1),
    refundRequested: z.boolean(),
    buyerUserId: z.uuid().nullable().optional(),
    startAt: occurredAt.optional(),
    payMethod: z.enum(['online', 'package', 'member_card']).optional(),
    forfeited: z.boolean().optional(),
    occurredAt,
  })
  .strict();

export const bookingCheckedInSchema = z
  .object({
    bookingId: z.uuid(),
    tenantId: z.uuid(),
    buyerUserId: z.uuid().nullable(),
    checkedInAt: occurredAt,
    method: z.enum(['qr', 'staff']),
    occurredAt,
  })
  .strict();

export const bookingChangedSchema = z
  .object({
    bookingId: z.uuid(),
    tenantId: z.uuid(),
    buyerUserId: z.uuid().nullable(),
    locationId: z.uuid(),
    previousStartAt: occurredAt,
    previousEndAt: occurredAt,
    startAt: occurredAt,
    endAt: occurredAt,
    changedBy: z.enum(['member', 'staff']),
    occurredAt,
  })
  .strict();
