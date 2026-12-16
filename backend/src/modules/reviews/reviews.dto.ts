import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const sportIdSchema = z.string().trim().regex(/^[a-z][a-z0-9_-]{0,39}$/);

export const usageDurationSchema = z
  .object({
    unit: z.enum(['months', 'hours']),
    value: z.number().positive().max(100_000),
  })
  .strict();

export const reviewContextSchema = z
  .object({
    sportId: sportIdSchema,
    levelLabel: z.string().trim().min(1).max(80),
    weapon: z.enum(['foil', 'epee', 'sabre']).optional(),
    level: z.number().int().min(1).max(5).optional(),
    usageDuration: usageDurationSchema,
    memberId: z.uuid().optional(),
  })
  .strict();

export const createReviewSchema = z
  .object({
    targetType: z.string().trim().min(1).max(64),
    targetId: z.string().trim().min(1).max(200),
    rating: z.number().int().min(1).max(5),
    title: z.string().trim().min(1).max(120).nullable().optional(),
    body: z.string().trim().min(1).max(3000),
    context: reviewContextSchema,
    assetIds: z.array(z.uuid()).max(6).optional(),
    orderId: z.uuid().optional(),
    bookingId: z.uuid().optional(),
  })
  .strict();

export const patchReviewSchema = z
  .object({
    rating: z.number().int().min(1).max(5).optional(),
    title: z.string().trim().min(1).max(120).nullable().optional(),
    body: z.string().trim().min(1).max(3000).optional(),
    context: reviewContextSchema.optional(),
    assetIds: z.array(z.uuid()).max(6).optional(),
  })
  .strict();

export const decisionSchema = z
  .object({
    decision: z.enum(['approve', 'reject', 'remove']),
  })
  .strict();

export class CreateReviewDto extends createZodDto(createReviewSchema) {}
export class PatchReviewDto extends createZodDto(patchReviewSchema) {}
export class DecisionDto extends createZodDto(decisionSchema) {}

export type ReviewContext = z.infer<typeof reviewContextSchema>;
export type CreateReviewInput = z.infer<typeof createReviewSchema>;
export type PatchReviewInput = z.infer<typeof patchReviewSchema>;
export type DecisionInput = z.infer<typeof decisionSchema>;
