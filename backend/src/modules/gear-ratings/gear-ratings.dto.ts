import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const SCORE_SOURCES = [
  'brand_sheet',
  'lab_test',
  'expert',
  'user_report',
  'ai_extracted',
  'seed_default',
  'aggregated_lab',
  'editorial',
] as const;

const labelKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/);

export const scoreInputSchema = z
  .object({
    key: labelKeySchema,
    score: z.number().int().min(0).max(100),
    source: z.enum(SCORE_SOURCES),
    noteZh: z.string().trim().max(200).nullable().optional(),
  })
  .strict();

export const replaceScoresSchema = z
  .object({
    scores: z.array(scoreInputSchema).max(12),
  })
  .strict();

export class ReplaceScoresDto extends createZodDto(replaceScoresSchema) {}

export type ScoreInput = z.infer<typeof scoreInputSchema>;
export type ReplaceScoresInput = z.infer<typeof replaceScoresSchema>;
