import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const frontDeskBookingCreatedSchema = z
  .object({
    tenantId: z.uuid(),
    orderId: z.uuid(),
    source: z.literal('front_desk'),
    membershipId: z.uuid(),
    slotIds: z.array(z.uuid()).min(1),
    occurredAt,
  })
  .strict();

export const frontDeskOfflinePaymentRecordedSchema = z
  .object({
    tenantId: z.uuid(),
    orderId: z.uuid(),
    channel: z.enum(['cash', 'venue_pos', 'external_wechat']),
    amountFen: z.number().int().positive(),
    membershipId: z.uuid(),
    occurredAt,
  })
  .strict();
