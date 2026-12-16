import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const packagePurchasedSchema = z
  .object({
    memberPackageId: z.uuid(),
    memberId: z.uuid(),
    tenantId: z.uuid(),
    sessionCount: z.number().int().positive(),
    expiresAt: occurredAt,
  })
  .strict();

export const packageBalanceLowSchema = z
  .object({
    memberPackageId: z.uuid(),
    memberId: z.uuid(),
    tenantId: z.uuid(),
    balance: z.number().int().nonnegative(),
    threshold: z.number().int().positive(),
  })
  .strict();

export const packageExpiredSchema = z
  .object({
    memberPackageId: z.uuid(),
    memberId: z.uuid(),
    tenantId: z.uuid(),
    forfeitedSessions: z.number().int().positive(),
  })
  .strict();

export const packageDebitedSchema = z
  .object({
    memberPackageId: z.uuid(),
    attendanceId: z.uuid(),
    balanceAfter: z.number().int().nonnegative(),
  })
  .strict();
