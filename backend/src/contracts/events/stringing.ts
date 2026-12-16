import { z } from 'zod';

// Ids and amounts only: no racket description, name or pickup code travels on an event.
const job = {
  stringingOrderId: z.uuid(),
  tenantId: z.uuid(),
  locationId: z.uuid(),
  buyerUserId: z.uuid(),
  occurredAt: z.iso.datetime(),
};

export const stringingOrderSchema = z.object(job).strict();

/** `refundFen` is what is being given back with this event; 0 when nothing is. */
export const stringingRefundSchema = z.object({ ...job, refundFen: z.number().int().min(0) }).strict();
