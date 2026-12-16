import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { EVENT_SPORTS } from './events.policy';

const id = z.uuid();
const regionCode = z.string().regex(/^\d{6}$/);
const genderRule = z.enum(['open', 'men', 'women', 'mixed']);
const level = z.number().int().min(1).max(5).nullable().default(null);

export const divisionBodySchema = z
  .object({
    name: z.string().trim().min(1).max(40),
    discipline: z.enum(['singles', 'doubles']),
    genderRule: genderRule.default('open'),
    entryUnit: z.enum(['person', 'pair']).default('person'),
    birthDateFrom: z.iso.date().nullable().default(null),
    birthDateTo: z.iso.date().nullable().default(null),
    levelMin: level,
    levelMax: level,
    capacity: z.number().int().min(1).max(512),
    feeFen: z.number().int().min(0).max(500_000),
  })
  .strict();

export const eventBodySchema = z
  .object({
    kind: z.enum(['game', 'tournament']),
    venueId: id,
    sportId: z.enum(EVENT_SPORTS),
    title: z.string().trim().min(2).max(80),
    description: z.string().trim().max(2000).default(''),
    rated: z.boolean(),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    signupOpensAt: z.iso.datetime().optional(),
    signupClosesAt: z.iso.datetime().optional(),
    refundCutoffHours: z.number().int().min(0).max(336).default(24),
    divisions: z.array(divisionBodySchema).min(1).max(30),
  })
  .strict();

export const eventQuerySchema = z.object({
  kind: z.enum(['game', 'tournament']),
  sport: z.enum(EVENT_SPORTS).optional(),
  cityCode: regionCode.optional(),
  districtCode: regionCode.optional(),
  clubId: id.optional(),
  venueId: id.optional(),
  discipline: z.enum(['singles', 'doubles']).optional(),
  genderRule: genderRule.optional(),
  rated: z.enum(['true', 'false']).optional(),
  level: z.coerce.number().int().min(1).max(5).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/** A partner in the caller's household, or a one-use code for someone outside it. */
const partner = z.union([z.object({ memberId: id }).strict(), z.object({ invite: z.literal(true) }).strict()]);

export const registerBodySchema = z
  .object({
    entries: z.array(z.object({ divisionId: id, memberId: id, partner: partner.optional() }).strict()).min(1).max(8),
    onFull: z.enum(['fail', 'waitlist']).default('fail'),
  })
  .strict();

export const acceptInviteBodySchema = z.object({ memberId: id }).strict();
export const emptyBodySchema = z.object({}).strict();
export const bulkBodySchema = z
  .object({
    rows: z.array(z.object({ divisionId: id, memberId: id, partnerMemberId: id.optional() }).strict()).min(1).max(50),
  })
  .strict();

// Written out rather than `.partial()`: a partial schema would still apply the create defaults and reset fields.
export const patchDivisionSchema = divisionBodySchema.extend({ id: id.optional() });
export const eventPatchSchema = z
  .object({
    version: z.number().int().min(1),
    kind: z.enum(['game', 'tournament']).optional(),
    venueId: id.optional(),
    sportId: z.enum(EVENT_SPORTS).optional(),
    title: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(2000).optional(),
    rated: z.boolean().optional(),
    startsAt: z.iso.datetime().optional(),
    endsAt: z.iso.datetime().optional(),
    signupOpensAt: z.iso.datetime().optional(),
    signupClosesAt: z.iso.datetime().optional(),
    refundCutoffHours: z.number().int().min(0).max(336).optional(),
    divisions: z.array(patchDivisionSchema).min(1).max(30).optional(),
  })
  .strict();

export const cancelEntryBodySchema = z.object({ acknowledgeNoRefund: z.boolean().default(false) }).strict();
export const reasonBodySchema = z.object({ reason: z.string().trim().min(2).max(200) }).strict();
export const reportBodySchema = z
  .object({ reason: z.enum(['spam', 'fraud', 'unsafe', 'abuse', 'other']), note: z.string().trim().max(500).default('') })
  .strict();

export const myQuerySchema = z.object({ state: z.enum(['upcoming', 'past']).default('upcoming') });
export const manageQuerySchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  status: z.enum(['draft', 'published', 'completed', 'cancelled']).optional(),
});
export const adminQuerySchema = z.object({
  q: z.string().trim().max(50).optional(),
  status: z.enum(['draft', 'published', 'completed', 'cancelled']).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

export class EventBodyDto extends createZodDto(eventBodySchema) {}
export class RegisterBodyDto extends createZodDto(registerBodySchema) {}
export class CancelEntryBodyDto extends createZodDto(cancelEntryBodySchema) {}
export class ReasonBodyDto extends createZodDto(reasonBodySchema) {}
export class ReportBodyDto extends createZodDto(reportBodySchema) {}
export class AcceptInviteBodyDto extends createZodDto(acceptInviteBodySchema) {}
export class BulkBodyDto extends createZodDto(bulkBodySchema) {}
export class EventPatchBodyDto extends createZodDto(eventPatchSchema) {}

export type EventInput = z.infer<typeof eventBodySchema>;
export type EventQuery = z.infer<typeof eventQuerySchema>;
export type RegisterInput = z.infer<typeof registerBodySchema>;
export type EventPatch = z.infer<typeof eventPatchSchema>;
export type BulkInput = z.infer<typeof bulkBodySchema>;
export type ReportInput = z.infer<typeof reportBodySchema>;
export type ManageQuery = z.infer<typeof manageQuerySchema>;
export type AdminQuery = z.infer<typeof adminQuerySchema>;
