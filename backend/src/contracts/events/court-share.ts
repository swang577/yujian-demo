import { z } from 'zod';

const occurredAt = z.iso.datetime();

/** `userId` paid or held the place; `ownerUserId` owns the booking. Both are adult accounts. */
export const courtShareJoinedSchema = z
  .object({
    bookingId: z.uuid(),
    tenantId: z.uuid(),
    shareId: z.uuid(),
    userId: z.uuid(),
    ownerUserId: z.uuid().nullable(),
    amountFen: z.number().int().positive(),
    occurredAt,
  })
  .strict();

export const courtShareEndedSchema = courtShareJoinedSchema
  .extend({ reason: z.enum(['left', 'booking_cancelled', 'not_accepted']), refunded: z.boolean(), byVenue: z.boolean().optional() })
  .strict();

export const courtTransferCompletedSchema = z
  .object({
    bookingId: z.uuid(),
    tenantId: z.uuid(),
    fromUserId: z.uuid(),
    toUserId: z.uuid(),
    priceFen: z.number().int().positive(),
    occurredAt,
  })
  .strict();

/** Money is owed on a booking. The consumer sends it after the transaction that recorded it has committed. */
export const courtShareMoneyDueSchema = z.object({ bookingId: z.uuid(), tenantId: z.uuid(), occurredAt }).strict();
