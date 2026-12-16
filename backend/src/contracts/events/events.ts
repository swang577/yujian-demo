import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const eventLifecycleSchema = z.object({ eventId: z.uuid(), tenantId: z.uuid(), occurredAt }).strict();

export const eventEntrySchema = z
  .object({
    entryId: z.uuid(),
    eventId: z.uuid(),
    divisionId: z.uuid(),
    tenantId: z.uuid(),
    userIds: z.array(z.uuid()),
    occurredAt,
  })
  .strict();
