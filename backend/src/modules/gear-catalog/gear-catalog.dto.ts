import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const slugSchema = z.string().trim().regex(/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/).max(80);
const skuSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
const codeSchema = z.string().trim().regex(/^[a-z][a-z0-9_]{0,40}$/);
const fieldKeySchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);

const jsonValue: z.ZodType = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValue), z.record(z.string(), jsonValue)]),
);

export const specInputSchema = z
  .object({
    key: fieldKeySchema,
    value: jsonValue,
    displayZh: z.string().max(200).nullable().optional(),
    source: z.enum(['brand_sheet', 'lab_test', 'expert', 'user_report', 'ai_extracted', 'seed_default']),
    reviewStatus: z.enum(['draft', 'in_review', 'published']).optional(),
  })
  .strict();

export const variantInputSchema = z
  .object({
    sku: skuSchema,
    sizeLabel: z.string().trim().min(1).max(40).nullable().optional(),
    handedness: z.enum(['left', 'right', 'ambidextrous', 'na']).optional(),
    msrpFen: z.number().int().nonnegative(),
    barcode: z.string().trim().min(1).max(64).nullable().optional(),
  })
  .strict();

export const createBrandSchema = z
  .object({
    slug: slugSchema,
    nameZh: z.string().trim().min(1).max(80),
    nameEn: z.string().trim().min(1).max(80),
    country: z.string().trim().min(2).max(80).nullable().optional(),
  })
  .strict();

export const createCategorySchema = z
  .object({
    sportId: z.string().trim().min(1).max(40),
    code: codeSchema,
    nameZh: z.string().trim().min(1).max(80),
    nameEn: z.string().trim().min(1).max(80),
    family: z.string().trim().min(1).max(40).nullable().optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();

export const createSchemaSchema = z
  .object({
    jsonSchema: z.record(z.string(), z.unknown()),
    uiSchema: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .strict();

export const patchSchemaSchema = createSchemaSchema
  .extend({
    schemaId: z.uuid(),
  })
  .strict();

const productFields = {
  nameZh: z.string().trim().min(1).max(120).optional(),
  nameEn: z.string().trim().min(1).max(120).optional(),
  summaryZh: z.string().trim().max(400).optional(),
  summaryEn: z.string().trim().max(400).optional(),
  brandId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
  variants: z.array(variantInputSchema).min(1).max(40).optional(),
  specs: z.array(specInputSchema).max(80).optional(),
  mediaAssetIds: z.array(z.uuid()).max(12).optional(),
};

export const createProductSchema = z
  .object({
    sportId: z.string().trim().min(1).max(40),
    categoryId: z.uuid(),
    brandId: z.uuid(),
    slug: slugSchema,
    nameZh: z.string().trim().min(1).max(120),
    nameEn: z.string().trim().min(1).max(120),
    summaryZh: z.string().trim().max(400).optional(),
    summaryEn: z.string().trim().max(400).optional(),
    variants: z.array(variantInputSchema).min(1).max(40),
    specs: z.array(specInputSchema).max(80).optional(),
    mediaAssetIds: z.array(z.uuid()).max(12).optional(),
  })
  .strict();

export const patchProductSchema = z.object(productFields).strict().refine((value) => Object.keys(value).length > 0);

export const patchProductBodySchema = z
  .object({ id: z.uuid().optional(), ...productFields })
  .strict()
  .refine((value) => Object.keys(value).filter((key) => key !== 'id').length > 0);

export class CreateBrandDto extends createZodDto(createBrandSchema) {}
export class CreateCategoryDto extends createZodDto(createCategorySchema) {}
export class CreateSchemaDto extends createZodDto(createSchemaSchema) {}
export class PatchSchemaDto extends createZodDto(patchSchemaSchema) {}
export class CreateProductDto extends createZodDto(createProductSchema) {}
export class PatchProductDto extends createZodDto(patchProductSchema) {}
export class PatchProductBodyDto extends createZodDto(patchProductBodySchema) {}

export type SpecInput = z.infer<typeof specInputSchema>;
export type VariantInput = z.infer<typeof variantInputSchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type PatchProductInput = z.infer<typeof patchProductSchema>;
