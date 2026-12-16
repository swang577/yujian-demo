import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const reviewPublishedSchema = z
  .object({
    reviewId: z.uuid(),
    authorAccountId: z.uuid(),
    targetType: z.string().min(1),
    targetId: z.string().min(1),
    rating: z.number().int().min(1).max(5),
    occurredAt,
  })
  .strict();

export const reviewRemovedSchema = z
  .object({
    reviewId: z.uuid(),
    actorId: z.uuid(),
    occurredAt,
  })
  .strict();
