import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ApiException } from '../../core/kernel/http/api.exception';

export const bookingRulesSchema = z
  .object({
    advanceDays: z.number().int().min(1).max(14).optional(),
    cancelCutoffHours: z.number().int().min(0).max(168).optional(),
    maxBookingsPerDay: z.number().int().min(1).max(20).nullable().optional(),
    noShowThreshold: z.number().int().min(1).max(10).nullable().optional(),
    suspensionDays: z.number().int().min(1).max(90).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);

export const cancelBookingSchema = z.object({ acknowledgeForfeit: z.boolean().optional() }).strict();

/** The cancel body is optional, so existing clients that send none keep working. */
export function parseCancel(body: unknown): { acknowledgeForfeit?: boolean } {
  const parsed = cancelBookingSchema.safeParse(body ?? {});
  if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
  return parsed.data;
}

export const reasonSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();

export const rescheduleSchema = z
  .object({
    slotIds: z.array(z.uuid()).min(1).max(24),
    expectedTotalFen: z.number().int().min(0).optional(),
  })
  .strict();

export class BookingRulesDto extends createZodDto(bookingRulesSchema) {}
export class ReasonDto extends createZodDto(reasonSchema) {}
export class RescheduleDto extends createZodDto(rescheduleSchema) {}

export const moveQuoteRequest = rescheduleSchema.pick({ slotIds: true });
export class MoveQuoteDto extends createZodDto(moveQuoteRequest) {}
export const moveQuoteResult = z.object({
  originalTotalFen: z.number().int(),
  totalFen: z.number().int(),
  differenceFen: z.number().int(),
}).strict();
