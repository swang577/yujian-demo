import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const text = (max: number) => z.string().trim().min(1).max(max);
const phone = z.string().trim().min(11).max(20);

export const adminVenueSchema = z
  .object({
    type: z.enum(['venue', 'club']),
    displayName: text(80),
    legalName: text(120),
    ownerPhone: phone,
    ownerName: text(40).optional(),
    location: z
      .object({
        name: text(80),
        addressLine: text(200),
        cityCode: text(12).optional(),
        districtCode: text(12).optional(),
        provinceCode: text(12).optional(),
        postalCode: text(12).optional(),
      })
      .strict(),
    uscc: text(18).optional(),
    legalRepresentativeName: text(40).optional(),
    contactPhone: phone.optional(),
    bankAccountName: text(120).optional(),
    offlineVerificationNote: z.string().trim().min(10).max(500).optional(),
  })
  .strict();

export const adminStaffSchema = z
  .object({ phone, displayName: text(40), role: z.enum(['owner', 'manager', 'front_desk', 'coach']) })
  .strict();

export const adminCoachSchema = z
  .object({
    phone,
    displayName: text(40),
    sportId: text(40),
    credential: text(120),
    yearsExperience: z.number().int().min(0).max(80),
    hourlyRateFen: z.number().int().positive().max(10_000_000),
    districtLabel: text(40),
  })
  .strict();

export class AdminVenueDto extends createZodDto(adminVenueSchema) {}
export class AdminStaffDto extends createZodDto(adminStaffSchema) {}
export class AdminCoachDto extends createZodDto(adminCoachSchema) {}

export const adminLocationListSchema = z.object({
  items: z.array(
    z.object({
      locationId: z.uuid(),
      tenantId: z.uuid(),
      venueName: z.string(),
      venueStatus: z.string(),
      name: z.string(),
      addressLine: z.string(),
      cityCode: z.string().nullable(),
      districtCode: z.string().nullable(),
      isPrimary: z.boolean(),
    }),
  ),
  nextCursor: z.string().nullable(),
});
