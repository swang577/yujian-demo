import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const customerSchema = z
  .object({
    userId: z.uuid().optional(),
    guestId: z.uuid().optional(),
  })
  .strict();

export const createGuestSchema = z
  .object({
    displayName: z.string().trim().min(1).max(40),
    phone: z.string().trim().min(8).max(20),
  })
  .strict();

export const courtBookingSchema = customerSchema
  .extend({
    locationId: z.uuid(),
    slotIds: z.array(z.uuid()).min(1).max(24),
  })
  .strict();

export const lessonBookingSchema = customerSchema
  .extend({
    coachProfileId: z.uuid(),
    lessonType: z.enum(['trial', 'private']),
    slotIds: z.array(z.uuid()).min(1).max(24),
    memberId: z.uuid().optional(),
  })
  .strict();

export const packageSaleSchema = z
  .object({
    memberId: z.uuid(),
    productId: z.uuid(),
  })
  .strict();

export const offlinePaymentSchema = z
  .object({
    channel: z.enum(['cash', 'venue_pos', 'external_wechat']),
    amountFen: z.number().int().min(1),
    note: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export const approvalSchema = z
  .object({
    orderId: z.uuid(),
    amountFen: z.number().int().min(1),
  })
  .strict();

export const checkInSchema = z
  .object({
    targetType: z.enum(['court_booking', 'lesson_booking', 'class_session']),
    targetId: z.uuid(),
    memberId: z.uuid().optional(),
  })
  .strict();

export class PackageSaleDto extends createZodDto(packageSaleSchema) {}
export class CreateGuestDto extends createZodDto(createGuestSchema) {}
export class CourtBookingDto extends createZodDto(courtBookingSchema) {}
export class LessonBookingDto extends createZodDto(lessonBookingSchema) {}
export class OfflinePaymentDto extends createZodDto(offlinePaymentSchema) {}
export class ApprovalDto extends createZodDto(approvalSchema) {}
export class CheckInDto extends createZodDto(checkInSchema) {}

export const daySheetSchema = z.object({
  date: z.string(),
  timezone: z.string(),
  rows: z.array(
    z.object({
      kind: z.enum(['slot', 'class_session']),
      id: z.uuid(),
      /** The booking holding the slot (null for class sessions and for slots booked without one). */
      bookingType: z.string().nullable(),
      bookingId: z.uuid().nullable(),
      customerLabel: z.string(),
      resource: z.string(),
      startAt: z.iso.datetime(),
      endAt: z.iso.datetime(),
      checkInStatus: z.string(),
      source: z.string(),
    }),
  ),
});
