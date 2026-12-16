import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const localTimeSchema = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/);

export const createHoldSchema = z
  .object({
    locationId: z.uuid(),
    slotIds: z.array(z.uuid()).min(1).max(24),
  })
  .strict();

export const createBookingSchema = createHoldSchema
  .extend({
    payMethod: z.enum(['member_card', 'package']),
    expectedTotalFen: z.number().int().min(0).optional(),
  })
  .strict();

export const pricingSchema = z
  .object({
    basePriceFenPerHour: z.number().int().positive().max(10_000_000),
    peakMultiplier: z.number().positive().max(10).optional(),
    weekdayPromoMultiplier: z.number().positive().max(10).optional(),
    weekdayPromoStartLocal: localTimeSchema.optional(),
    weekdayPromoEndLocal: localTimeSchema.optional(),
  })
  .strict();

export const checkInSchema = z
  .object({
    token: z.string().min(1).max(2000),
  })
  .strict();

export const overrideSchema = z
  .object({
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const myCourtBookingSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  locationId: z.uuid(),
  buyerUserId: z.uuid().nullable(),
  orderId: z.uuid().nullable(),
  transferred: z.boolean(),
  status: z.enum(['confirmed', 'cancelled', 'checked_in']),
  slotIds: z.array(z.uuid()),
  resourceId: z.uuid(),
  totalFen: z.number().int(),
  startAt: z.iso.datetime(),
  endAt: z.iso.datetime(),
  sportId: z.string(),
  pricingSnapshot: z.object({
    locationName: z.string(),
    resourceName: z.string(),
    sportId: z.string(),
    lines: z.array(z.object({ slotId: z.uuid(), startAt: z.iso.datetime(), endAt: z.iso.datetime(), multiplier: z.string(), priceFen: z.number().int() })),
    totalFen: z.number().int(),
  }),
  cancelledAt: z.iso.datetime().nullable(),
  checkedInAt: z.iso.datetime().nullable(),
  checkInOverride: z.boolean(),
  checkInOverrideReason: z.string().nullable(),
  payMethod: z.enum(['online', 'package', 'member_card']),
  channel: z.enum(['app', 'desk']),
  cancelCutoffHours: z.number().int(),
  freeCancelUntil: z.iso.datetime(),
  forfeitedAt: z.iso.datetime().nullable(),
  waivedAt: z.iso.datetime().nullable(),
});

export const myCourtBookingListSchema = z.object({ items: z.array(myCourtBookingSchema), nextCursor: z.string().nullable() });

export class CreateHoldDto extends createZodDto(createHoldSchema) {}
export class CreateBookingDto extends createZodDto(createBookingSchema) {}
export class PricingDto extends createZodDto(pricingSchema) {}
export class CheckInDto extends createZodDto(checkInSchema) {}
export class OverrideDto extends createZodDto(overrideSchema) {}
