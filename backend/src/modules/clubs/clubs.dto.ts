import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CLUB_SPORTS } from './clubs.policy';

export const sportSchema = z.enum(CLUB_SPORTS);
const regionCode = z.string().regex(/^\d{6}$/);
// Repeats are accepted and removed by the service. A transform here could not be described in OpenAPI.
const sports = z.array(sportSchema).min(1).max(20);

export const listQuerySchema = z.object({
  sport: sportSchema.optional(),
  cityCode: regionCode.optional(),
  districtCode: regionCode.optional(),
  q: z.string().trim().max(50).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const filtersQuerySchema = z.object({ sport: sportSchema.optional() });

export const profileBodySchema = z
  .object({
    displayName: z.string().trim().min(2).max(60),
    intro: z.string().trim().max(2000).default(''),
    sports,
    publicPhone: z
      .string()
      .regex(/^\+?\d[\d-]{6,19}$/)
      .nullable()
      .default(null),
    coverAssetId: z.uuid().nullable().default(null),
    acceptsPlayerRanked: z.boolean().default(true),
    version: z.number().int().min(0),
  })
  .strict();

export const venueBodySchema = z
  .object({
    cityCode: regionCode,
    districtCode: regionCode,
    sports,
    unitCount: z.number().int().min(1).max(200).nullable().default(null),
    note: z.string().trim().max(500).default(''),
  })
  .strict();

export const hideBodySchema = z.object({ reason: z.string().trim().min(2).max(200) }).strict();

export const moderationDecisionSchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
    submissionId: z.uuid(),
    reason: z.string().trim().min(2).max(200),
  })
  .strict();

export class ProfileBodyDto extends createZodDto(profileBodySchema) {}
export class VenueBodyDto extends createZodDto(venueBodySchema) {}
export class HideBodyDto extends createZodDto(hideBodySchema) {}
export class ModerationDecisionDto extends createZodDto(moderationDecisionSchema) {}

export type ListQuery = z.infer<typeof listQuerySchema>;
export type ProfileInput = z.infer<typeof profileBodySchema>;
export type VenueInput = z.infer<typeof venueBodySchema>;
export type ModerationDecisionInput = z.infer<typeof moderationDecisionSchema>;
