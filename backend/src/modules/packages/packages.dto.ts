import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const createProductSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    sessionCount: z.number().int().min(1).max(10_000),
    priceFen: z.number().int().min(0).max(100_000_000),
    validityDays: z.number().int().min(1).max(3650),
    applicableTemplateIds: z.array(z.uuid()).max(100).nullable().optional(),
    applicableLessonTypes: z.array(z.literal('private')).max(1).nullable().optional(),
    sportId: z.string().trim().min(1).max(40),
  })
  .strict();

export const purchaseQuoteSchema = z
  .object({
    productId: z.uuid(),
    memberId: z.uuid(),
    previousMemberPackageId: z.uuid().optional(),
  })
  .strict();

export const adjustmentSchema = z
  .object({
    sessionDelta: z
      .number()
      .int()
      .min(-10_000)
      .max(10_000)
      .refine((value) => value !== 0),
    reasonCode: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[a-z0-9_]+$/),
    reasonText: z.string().trim().min(1).max(500),
  })
  .strict();

export class CreateProductDto extends createZodDto(createProductSchema) {}
export class PurchaseQuoteDto extends createZodDto(purchaseQuoteSchema) {}
export class AdjustmentDto extends createZodDto(adjustmentSchema) {}

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type PurchaseQuoteInput = z.infer<typeof purchaseQuoteSchema>;
export type AdjustmentInput = z.infer<typeof adjustmentSchema>;
