import { z } from 'zod';

const occurredAt = z.iso.datetime();

const bookingRefSchema = z
  .object({
    type: z.string().min(1),
    id: z.string().min(1),
  })
  .strict();

export const slotHeldSchema = z
  .object({
    tenantId: z.uuid(),
    slotIds: z.array(z.uuid()).min(1),
    orderId: z.uuid(),
    expiresAt: occurredAt,
    occurredAt,
  })
  .strict();

export const slotReleasedSchema = z
  .object({
    tenantId: z.uuid(),
    slotIds: z.array(z.uuid()).min(1),
    orderId: z.uuid().nullable(),
    reason: z.string().min(1),
    occurredAt,
  })
  .strict();

export const slotConfirmedSchema = z
  .object({
    tenantId: z.uuid(),
    slotIds: z.array(z.uuid()).min(1),
    orderId: z.uuid().nullable(),
    bookingRef: bookingRefSchema.nullable(),
    occurredAt,
  })
  .strict();

export const slotBlockedSchema = z
  .object({
    tenantId: z.uuid(),
    resourceId: z.uuid(),
    startAt: occurredAt,
    endAt: occurredAt,
    actorMembershipId: z.uuid(),
    occurredAt,
  })
  .strict();

export const resourcesUpdatedSchema = z
  .object({
    tenantId: z.uuid(),
    resourceId: z.uuid(),
    change: z.string().min(1),
    occurredAt,
  })
  .strict();
