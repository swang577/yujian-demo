import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { STATUSES } from './stringing.policy';

const fen = z.number().int().min(0).max(1_000_000);
const text = (max: number) => z.string().trim().min(1).max(max);
/** Pounds, in half pounds. */
const tension = z.number().min(10).max(80).multipleOf(0.5);

export const venueSettingsSchema = z
  .object({
    enabled: z.boolean(),
    labourFeeFen: fen,
    turnaroundHours: z.number().int().min(1).max(720),
    dropOffDays: z.number().int().min(1).max(90).default(7),
    collectDays: z.number().int().min(1).max(365).default(30),
    note: text(500).nullable().optional(),
  })
  .strict();

export const venueViewSchema = z.object({
  locationId: z.uuid(),
  tenantId: z.uuid(),
  locationName: z.string(),
  enabled: z.boolean(),
  suspended: z.boolean(),
  labourFeeFen: z.number().int(),
  turnaroundHours: z.number().int(),
  dropOffDays: z.number().int(),
  collectDays: z.number().int(),
  note: z.string().nullable(),
});

const stringFields = {
  brand: text(40),
  name: text(60),
  priceFen: fen,
  tensionMinLbs: tension,
  tensionMaxLbs: tension,
};
export const stringCreateSchema = z.object(stringFields).strict();
export const stringPatchSchema = z.object({ ...stringFields, active: z.boolean() }).partial().strict();

export const stringViewSchema = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  brand: z.string(),
  name: z.string(),
  priceFen: z.number().int(),
  tensionMinLbs: z.number(),
  tensionMaxLbs: z.number(),
  active: z.boolean(),
});

export const priceListSchema = venueViewSchema.extend({ strings: z.array(stringViewSchema) });

export const orderCreateSchema = z
  .object({
    stringOptionId: z.uuid(),
    tensionLbs: tension,
    racketDescription: text(200),
    note: text(200).optional(),
    memberId: z.uuid().optional(),
    payMethod: z.enum(['online', 'member_card']),
    /** The total the client showed. If the price list moved since, the order is refused. */
    expectedTotalFen: fen.optional(),
  })
  .strict();

const time = z.string().nullable();

export const orderViewSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  locationId: z.uuid(),
  locationName: z.string(),
  status: z.enum(STATUSES),
  memberId: z.uuid().nullable(),
  racketDescription: z.string(),
  stringName: z.string(),
  tensionLbs: z.number(),
  note: z.string().nullable(),
  stringFeeFen: z.number().int(),
  labourFeeFen: z.number().int(),
  totalFen: z.number().int(),
  refundedFen: z.number().int(),
  refundPendingFen: z.number().int(),
  payMethod: z.enum(['online', 'member_card']),
  orderId: z.uuid().nullable(),
  /** Only in the buyer's own view, while there is a racket to collect. */
  pickupCode: z.string().nullable(),
  redoCount: z.number().int(),
  workStarted: z.boolean(),
  dropOffOverdue: z.boolean(),
  collectionOverdue: z.boolean(),
  dropOffBy: time,
  dueAt: time,
  collectBy: time,
  paidAt: time,
  receivedAt: time,
  readyAt: time,
  collectedAt: time,
  cancelledAt: time,
  createdAt: z.string(),
});

export const orderListSchema = z.object({ items: z.array(orderViewSchema), nextCursor: z.string().nullable() });

export const memberCancelSchema = z.object({ reason: text(200).optional() }).strict();
export const staffCancelSchema = z.object({ reason: text(200), waive: z.boolean().default(false) }).strict();
export const collectSchema = z.object({ pickupCode: text(12) }).strict();
export const complaintSchema = z
  .object({ resolution: z.enum(['redo', 'refund', 'rejected']), reason: text(500), refundFen: fen.min(1).optional() })
  .strict()
  .refine((value) => (value.resolution === 'refund') === (value.refundFen !== undefined), { message: 'refundFen goes with a refund' });
export const suspendSchema = z.object({ suspended: z.boolean(), reason: text(200) }).strict();
export const platformCancelSchema = z.object({ reason: text(200) }).strict();

export class VenueSettingsDto extends createZodDto(venueSettingsSchema) {}
export class StringCreateDto extends createZodDto(stringCreateSchema) {}
export class StringPatchDto extends createZodDto(stringPatchSchema) {}
export class OrderCreateDto extends createZodDto(orderCreateSchema) {}
export class MemberCancelDto extends createZodDto(memberCancelSchema) {}
export class StaffCancelDto extends createZodDto(staffCancelSchema) {}
export class CollectDto extends createZodDto(collectSchema) {}
export class ComplaintDto extends createZodDto(complaintSchema) {}
export class SuspendDto extends createZodDto(suspendSchema) {}
export class PlatformCancelDto extends createZodDto(platformCancelSchema) {}

export type VenueSettings = z.infer<typeof venueSettingsSchema>;
export type VenueView = z.infer<typeof venueViewSchema>;
export type StringView = z.infer<typeof stringViewSchema>;
export type OrderInput = z.infer<typeof orderCreateSchema>;
export type OrderView = z.infer<typeof orderViewSchema>;
export type ComplaintInput = z.infer<typeof complaintSchema>;
