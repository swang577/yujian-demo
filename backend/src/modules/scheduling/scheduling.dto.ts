import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const localTimeSchema = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/);
const localDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const resourceSchema = z
  .object({
    locationId: z.uuid(),
    type: z.enum(['court', 'piste', 'coach', 'room']),
    name: z.string().trim().min(1).max(80),
    slotMinutes: z.union([z.literal(30), z.literal(45), z.literal(60), z.literal(90)]).optional(),
    displayIndex: z.number().int().min(0).max(10_000).optional(),
    sportId: z.string().trim().min(1).max(40).nullable().optional(),
    externalRef: z
      .object({
        type: z.string().trim().min(1).max(40),
        id: z.string().trim().min(1).max(80),
      })
      .strict()
      .nullable()
      .optional(),
    coachUserId: z.uuid().optional(),
  })
  .strict();

export const availabilitySchema = z
  .object({
    rules: z
      .array(
        z
          .object({
            dayOfWeek: z.number().int().min(0).max(6),
            startLocalTime: localTimeSchema,
            endLocalTime: localTimeSchema,
            effectiveFrom: localDateSchema,
            effectiveTo: localDateSchema.nullable().optional(),
          })
          .strict(),
      )
      .max(70),
    exceptions: z
      .array(
        z
          .object({
            localDate: localDateSchema,
            closed: z.boolean(),
            startLocalTime: localTimeSchema.nullable().optional(),
            endLocalTime: localTimeSchema.nullable().optional(),
            reason: z.string().trim().max(200).optional(),
          })
          .strict(),
      )
      .max(60)
      .optional(),
  })
  .strict();

export const blockSchema = z
  .object({
    startAt: z.iso.datetime(),
    endAt: z.iso.datetime(),
    reason: z.string().trim().min(1).max(200),
  })
  .strict();

export const holdSchema = z
  .object({
    slotIds: z.array(z.uuid()).min(1),
    orderId: z.uuid(),
    expiresAt: z.iso.datetime(),
  })
  .strict();

export const releaseSchema = z.object({ orderId: z.uuid() }).strict();

export const confirmSchema = z
  .object({
    orderId: z.uuid(),
    bookingRef: z
      .object({
        type: z.string().trim().min(1).max(80),
        id: z.string().trim().min(1).max(80),
      })
      .strict(),
  })
  .strict();

export class ResourceDto extends createZodDto(resourceSchema) {}
export class AvailabilityDto extends createZodDto(availabilitySchema) {}
export class BlockDto extends createZodDto(blockSchema) {}
export class HoldDto extends createZodDto(holdSchema) {}
export class ReleaseDto extends createZodDto(releaseSchema) {}
export class ConfirmDto extends createZodDto(confirmSchema) {}
