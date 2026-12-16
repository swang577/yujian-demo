import { z } from 'zod';

export const rankingMatchSchema = z
  .object({
    matchId: z.uuid(),
    eventId: z.uuid(),
    tenantId: z.uuid(),
    userIds: z.array(z.uuid()),
    occurredAt: z.iso.datetime(),
  })
  .strict();
