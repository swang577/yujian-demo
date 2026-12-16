import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const aiAdvisorMessageLoggedSchema = z
  .object({
    sessionId: z.uuid(),
    messageId: z.uuid(),
    accountId: z.uuid(),
    occurredAt,
  })
  .strict();
