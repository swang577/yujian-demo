import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AGE_GROUPS } from './rankings.policy';

const id = z.uuid();
const points = z.number().int().min(0).max(45);
const sport = z.enum(['badminton', 'fencing']);
const discipline = z.enum(['singles', 'doubles']);
const reason = z.string().trim().min(4).max(200);

export const matchBodySchema = z
  .object({
    eventId: id,
    divisionId: id.nullable().default(null),
    discipline,
    roundLabel: z.string().trim().max(40).default(''),
    playedAt: z.iso.datetime(),
    sideA: z.array(id).min(1).max(2),
    sideB: z.array(id).min(1).max(2),
    outcome: z.enum(['played', 'walkover', 'retired']).default('played'),
    winner: z.enum(['a', 'b']),
    scores: z.array(z.tuple([points, points])).max(3),
  })
  .strict();

export const correctBodySchema = matchBodySchema.omit({ eventId: true }).extend({ version: z.number().int().min(1), reason }).strict();
export const voidBodySchema = z.object({ version: z.number().int().min(1), reason }).strict();
export const replayBodySchema = z.object({ sport, discipline, reason }).strict();
export const placementsBodySchema = z
  .object({ placements: z.array(z.object({ entryId: id, placement: z.number().int().min(1).max(64) }).strict()).max(512) })
  .strict();
export const boardQuerySchema = z.object({
  sport,
  discipline,
  cityCode: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  clubId: id.optional(),
  ageGroup: z.enum(AGE_GROUPS).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const listingBodySchema = z.object({ mode: z.enum(['named', 'anonymous']) }).strict();
export const adminMatchQuerySchema = z.object({
  eventId: id.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

export class MatchBodyDto extends createZodDto(matchBodySchema) {}
export class CorrectBodyDto extends createZodDto(correctBodySchema) {}
export class VoidBodyDto extends createZodDto(voidBodySchema) {}
export class ReplayBodyDto extends createZodDto(replayBodySchema) {}
export class PlacementsBodyDto extends createZodDto(placementsBodySchema) {}
export class ListingBodyDto extends createZodDto(listingBodySchema) {}

export type MatchInput = z.infer<typeof matchBodySchema>;
export type CorrectInput = z.infer<typeof correctBodySchema>;
export type VoidInput = z.infer<typeof voidBodySchema>;
export type ReplayInput = z.infer<typeof replayBodySchema>;
export type PlacementsInput = z.infer<typeof placementsBodySchema>;
export type BoardQuery = z.infer<typeof boardQuerySchema>;
export type AdminMatchQuery = z.infer<typeof adminMatchQuerySchema>;
