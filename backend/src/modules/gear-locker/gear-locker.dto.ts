import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const labelSchema = z.string().trim().min(1).max(120);
const sportSchema = z.string().trim().regex(/^[a-z][a-z0-9_-]{0,39}$/);

export const createItemSchema = z
  .object({
    productId: z.uuid().optional(),
    variantId: z.uuid().optional(),
    externalLabel: labelSchema.optional(),
    sportId: sportSchema.optional(),
    sizeLabel: z.string().trim().max(40).optional(),
    sinceDate: dateSchema,
    usageHours: z.number().finite().nonnegative().max(999999.9),
    healthPercent: z.number().int().min(0).max(100),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict()
  .refine((value) => Boolean(value.productId) !== Boolean(value.externalLabel), { message: 'product or label' })
  .refine((value) => Boolean(value.productId) || !value.variantId, { message: 'variant' });

export const patchItemSchema = z
  .object({
    sizeLabel: z.string().trim().max(40).optional(),
    sinceDate: dateSchema.optional(),
    usageHours: z.number().finite().nonnegative().max(999999.9).optional(),
    healthPercent: z.number().int().min(0).max(100).optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined));

export class CreateItemDto extends createZodDto(createItemSchema) {}
export class PatchItemDto extends createZodDto(patchItemSchema) {}

export type CreateItemInput = z.infer<typeof createItemSchema>;
export type PatchItemInput = z.infer<typeof patchItemSchema>;
