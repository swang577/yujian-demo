import { z } from 'zod';

const occurredAt = z.iso.datetime();

// Ids only: push text is visible on a locked screen, so no address, item name or pickup code travels here.
const order = {
  shopOrderId: z.uuid(),
  orderId: z.uuid(),
  buyerUserId: z.uuid(),
  method: z.enum(['shipping', 'pickup']),
  occurredAt,
};

export const shopOrderSchema = z.object(order).strict();

export const shopOrderShippedSchema = z
  .object({ ...order, carrier: z.string().min(1), trackingNo: z.string().min(1) })
  .strict();

export const shopReturnSchema = z
  .object({
    returnId: z.uuid(),
    shopOrderId: z.uuid(),
    orderId: z.uuid(),
    buyerUserId: z.uuid(),
    kind: z.enum(['return', 'exchange']),
    occurredAt,
  })
  .strict();
