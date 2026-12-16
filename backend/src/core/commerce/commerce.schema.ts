import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ORDER_STATUSES } from './commerce.policy';

export const displayStatusSchema = z
  .object({
    key: z.string(),
    zh: z.string(),
    en: z.string(),
  })
  .strict();

const metadataSchema = z.record(z.string(), z.json());

export const orderLineSchema = z
  .object({
    id: z.uuid(),
    lineType: z.string(),
    title: z.string(),
    subtitle: z.string(),
    quantity: z.number().int(),
    unitPriceFen: z.number().int(),
    lineTotalFen: z.number().int(),
    amountFen: z.number().int(),
    refundedFen: z.number().int(),
    refundPendingFen: z.number().int(),
    displayStatus: displayStatusSchema,
    autoFulfill: z.boolean(),
    refType: z.string().nullable(),
    refId: z.string().nullable(),
    memberId: z.uuid().nullable(),
    metadata: metadataSchema,
  })
  .strict();

export const orderSchema = z
  .object({
    id: z.uuid(),
    orderNo: z.string(),
    status: z.enum(ORDER_STATUSES),
    displayStatus: displayStatusSchema,
    lines: z.array(orderLineSchema),
    subtotalFen: z.number().int(),
    discountFen: z.number().int(),
    totalFen: z.number().int(),
    payableFen: z.number().int(),
    currency: z.literal('CNY'),
    payeeType: z.literal('platform'),
    expiresAt: z.iso.datetime(),
    paidAt: z.iso.datetime().nullable(),
    fulfilledAt: z.iso.datetime().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    cancelReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .strict();

export const orderListSchema = z
  .object({
    items: z.array(orderSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export const adminOrderSchema = orderSchema
  .extend({ buyerUserId: z.uuid().nullable(), buyerPhoneMasked: z.string().nullable() })
  .strict();

export const adminSearchSchema = z.object({
  orderNo: z.string().trim().min(1).max(64).optional(),
  phone: z.string().trim().min(1).max(32).optional(),
  cursor: z.string().max(1024).optional(),
  limit: z.number().int().min(1).max(50).optional(),
}).strict().refine((v) => Boolean(v.phone) !== Boolean(v.orderNo));
export class AdminSearchDto extends createZodDto(adminSearchSchema) {}

export const adminOrderListSchema = z.object({ items: z.array(adminOrderSchema), nextCursor: z.string().nullable() }).strict();

export const createOrderSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            type: z.string().min(1).max(64),
            refId: z.string().min(1).max(200).optional(),
            quantity: z.number().int().min(1).max(99),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();

export const createPaymentSchema = z
  .object({
    provider: z.enum(['mock', 'wechatpay', 'alipay']),
    clientType: z.string().min(1).max(32),
  })
  .strict();

export const paymentSchema = z
  .object({
    paymentIntentId: z.uuid(),
    provider: z.enum(['mock', 'wechatpay', 'alipay']),
    status: z.literal('requires_action'),
    clientPayload: z.record(z.string(), z.string()),
  })
  .strict();

export const refundSchema = z
  .object({
    amountFen: z.number().int().min(1),
    reasonCode: z.string().min(1).max(64),
    reasonText: z.string().min(1).max(500),
    /** The order line the money is for. Needed unless only one line has money on it or all of it goes back. */
    lineId: z.uuid().optional(),
  })
  .strict();

export const refundResultSchema = z
  .object({
    refundId: z.uuid(),
    orderId: z.uuid(),
    amountFen: z.number().int(),
    status: z.enum(ORDER_STATUSES),
    partial: z.boolean(),
    /** Present when the provider has accepted the refund and the money is still on its way. */
    processing: z.literal(true).optional(),
  })
  .strict();

export const webhookAckSchema = z.union([
  z.object({ received: z.literal(true) }).strict(),
  z.object({ code: z.literal('DUPLICATE_EVENT') }).strict(),
]);

export class CreateOrderDto extends createZodDto(createOrderSchema) {}
export class CreatePaymentDto extends createZodDto(createPaymentSchema) {}
export const adminRefundItemSchema = z
  .object({
    id: z.uuid(),
    orderId: z.uuid(),
    orderNo: z.string(),
    amountFen: z.number().int(),
    status: z.enum(['pending', 'succeeded', 'failed']),
    source: z.enum(['admin', 'module', 'system']),
    reasonCode: z.string(),
    lineTypes: z.array(z.string()),
    attempts: z.number().int(),
    alerted: z.boolean(),
    lastError: z.string().nullable(),
    lastAttemptAt: z.iso.datetime().nullable(),
    nextAttemptAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    processing: z.boolean(),
  })
  .strict();

export const adminRefundPageSchema = z.object({ items: z.array(adminRefundItemSchema), nextCursor: z.string().nullable() }).strict();

export class RefundDto extends createZodDto(refundSchema) {}

export type OrderView = z.infer<typeof orderSchema>;
export type PaymentView = z.infer<typeof paymentSchema>;
export type CreateOrderBody = z.infer<typeof createOrderSchema>;
