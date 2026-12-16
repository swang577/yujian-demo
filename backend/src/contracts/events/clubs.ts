import { z } from 'zod';

export const clubProfilePublishedSchema = z.object({ tenantId: z.uuid() }).strict();

export const clubProfileHiddenSchema = z
  .object({
    tenantId: z.uuid(),
    hiddenBy: z.enum(['merchant', 'admin', 'system']),
    occurredAt: z.iso.datetime(),
  })
  .strict();
