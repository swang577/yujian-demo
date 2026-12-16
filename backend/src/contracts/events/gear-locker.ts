import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const gearLockerItemAddedSchema = z
  .object({
    itemId: z.uuid(),
    memberId: z.uuid(),
    householdId: z.uuid(),
    productId: z.uuid().nullable(),
    externalLabel: z.string().nullable(),
    source: z.enum(['manual', 'order', 'import']),
    occurredAt,
  })
  .strict();

export const gearLockerItemUpdatedSchema = z
  .object({
    itemId: z.uuid(),
    changedFields: z.array(z.string().min(1)),
    occurredAt,
  })
  .strict();

export const gearLockerItemRemovedSchema = z
  .object({
    itemId: z.uuid(),
    memberId: z.uuid(),
    occurredAt,
  })
  .strict();
