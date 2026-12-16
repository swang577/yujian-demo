import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { MAX_PARTY_SIZE } from './court-share.policy';

const payMethod = z.enum(['online', 'member_card']);

export const openSharingSchema = z
  .object({
    partySize: z.number().int().min(2).max(MAX_PARTY_SIZE),
    places: z.number().int().min(1).max(MAX_PARTY_SIZE - 1),
  })
  .strict()
  .refine((value) => value.places < value.partySize, { path: ['places'] });

export const joinSchema = z
  .object({
    payMethod,
    /** A child of the caller's household. Omitted: the caller. */
    memberId: z.uuid().optional(),
    expectedShareFen: z.number().int().positive(),
    acknowledgeForfeit: z.boolean().optional(),
  })
  .strict();

export const listingSchema = z.object({ priceFen: z.number().int().positive() }).strict();

export const buySchema = z
  .object({ payMethod, expectedPriceFen: z.number().int().positive(), acknowledgeForfeit: z.boolean().optional() })
  .strict();

export const leaveSchema = z.object({ acknowledgeForfeit: z.boolean().optional() }).strict();

export class OpenSharingDto extends createZodDto(openSharingSchema) {}
export class JoinDto extends createZodDto(joinSchema) {}
export class ListingDto extends createZodDto(listingSchema) {}
export class BuyDto extends createZodDto(buySchema) {}
