import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const gearProductPublishedSchema = z
  .object({
    productId: z.uuid(),
    sportId: z.string().min(1),
    categoryCode: z.string().min(1),
    occurredAt,
  })
  .strict();

export const gearProductUpdatedSchema = z
  .object({
    productId: z.uuid(),
    changedFields: z.array(z.string().min(1)),
    occurredAt,
  })
  .strict();

export const gearCategorySchemaUpdatedSchema = z
  .object({
    categoryId: z.uuid(),
    sportId: z.string().min(1),
    version: z.number().int().positive(),
    occurredAt,
  })
  .strict();
