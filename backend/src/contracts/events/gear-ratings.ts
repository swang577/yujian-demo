import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const gearRatingsUpdatedSchema = z
  .object({
    productId: z.uuid(),
    occurredAt,
  })
  .strict();
