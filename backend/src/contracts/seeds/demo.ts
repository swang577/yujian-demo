import { z } from 'zod';

const sport = z.enum(['fencing', 'badminton']);
const productSport = z.enum(['fencing', 'badminton', 'general']);

export const venuesSchema = z.array(
  z
    .object({
      id: z.string().min(1),
      name: z.string().min(1),
      sports: z.array(sport).min(1),
      district: z.string().min(1),
      distance: z.string().min(1),
      priceLabel: z.string().min(1),
      summary: z.string().min(1),
    })
    .strict(),
).min(1);

export const courtsSchema = z.array(
  z
    .object({
      id: z.string().min(1),
      venueId: z.string().min(1),
      sport,
      kind: z.enum(['piste', 'court']),
      label: z.string().min(1),
      hourlyPriceCny: z.number().int().positive(),
    })
    .strict(),
).min(1);

export const coachesSchema = z.array(
  z
    .object({
      name: z.string().min(1),
      sport,
      title: z.string().min(1),
      years: z.number().int().nonnegative(),
      hourlyPriceCny: z.number().int().positive(),
      rating: z.number().min(0).max(5),
      district: z.string().min(1),
    })
    .strict(),
).min(1);

export const gearCategoriesSchema = z.array(
  z
    .object({
      id: z.string().min(1),
      sport: productSport,
      name: z.string().min(1),
      group: z.string().min(1),
      dimensions: z.array(z.string()),
    })
    .strict(),
).min(1);

export const gearProductsSchema = z.array(
  z
    .object({
      id: z.string().min(1),
      sport: productSport,
      category: z.string().min(1),
      brand: z.string().min(1),
      name: z.string().min(1),
      priceCny: z.number().int().positive(),
      summary: z.string().min(1),
    })
    .strict(),
).min(1);

const fieldSchema = z
  .object({
    name: z.string().min(1),
    type: z.string().min(1),
    example: z.string().min(1),
    source: z.string().min(1),
  })
  .strict();

const fencingSpecSchema = z
  .object({
    productId: z.string().min(1),
    sport: z.literal('fencing'),
    category: z.string().min(1),
    weapons: z.array(z.enum(['foil', 'epee', 'sabre'])).min(1),
    protectionLevelN: z.number().int().positive().nullable(),
    handed: z.boolean(),
    ratings: z.record(z.string(), z.number()),
    spec: z.string().min(1),
  })
  .strict();

const racketSpecSchema = z
  .object({
    productId: z.string().min(1),
    sport: z.literal('badminton'),
    weightClass: z.string().min(1),
    balance: z.string().min(1),
    shaft: z.string().min(1),
    maxTensionLbs: z.number().int().positive(),
    style: z.string().min(1),
    level: z.string().min(1),
    ratings: z.record(z.string(), z.number()),
  })
  .strict();

export const gearSpecsSchema = z
  .object({
    fieldSchemas: z
      .object({
        fencing: z.array(fieldSchema).min(1),
        badminton: z.array(fieldSchema).min(1),
      })
      .strict(),
    products: z.array(z.union([fencingSpecSchema, racketSpecSchema])).min(1),
  })
  .strict();

export const stringsSchema = z.array(
  z
    .object({
      id: z.string().min(1),
      name: z.string().min(1),
      ratings: z.record(z.string(), z.number()),
      summary: z.string().min(1),
    })
    .strict(),
).min(1);

export const shuttlesSchema = z.array(
  z
    .object({
      id: z.string().min(1),
      brand: z.string().min(1),
      name: z.string().min(1),
      priceCny: z.number().int().positive(),
      grade: z.string().min(1),
      summary: z.string().min(1),
    })
    .strict(),
).min(1);

export const eventsSchema = z.array(
  z
    .object({
      id: z.string().min(1),
      month: z.string().regex(/^\d{2}$/),
      day: z.string().regex(/^\d{2}$/),
      sport,
      name: z.string().min(1),
      level: z.string().min(1),
      venue: z.string().min(1),
      status: z.string().min(1),
      badge: z.string(),
    })
    .strict(),
).min(1);

const rankingRowSchema = z
  .object({
    name: z.string().min(1),
    club: z.string().min(1),
    region: z.string().min(1),
    score: z.number(),
    change: z.string().min(1),
    recent: z.string().min(1),
  })
  .strict();

export const rankingsSchema = z.array(
  z
    .object({
      id: z.string().min(1),
      sport,
      name: z.string().min(1),
      metric: z.string().min(1),
      rows: z.array(rankingRowSchema).min(1),
      highlight: rankingRowSchema.extend({ rank: z.number().int().positive() }).strict().optional(),
    })
    .strict(),
).min(1);

export const postsSchema = z.array(
  z
    .object({
      author: z.string().min(1),
      authorTitle: z.string().min(1),
      sport,
      kind: z.string().min(1),
      body: z.string().min(1),
      productId: z.string().min(1),
      likes: z.number().int().nonnegative(),
      comments: z.number().int().nonnegative(),
    })
    .strict(),
).min(1);

export const storesSchema = z.array(
  z
    .object({
      name: z.string().min(1),
      address: z.string().min(1),
      hours: z.string().min(1),
      services: z.array(z.string().min(1)).min(1),
      distance: z.string().min(1),
      chartValues: z.tuple([z.number(), z.number()]),
    })
    .strict(),
).min(1);

export const clubPackagesSchema = z.array(
  z.discriminatedUnion('kind', [
    z
      .object({
        id: z.string().min(1),
        kind: z.literal('lesson'),
        club: z.string().min(1),
        sport,
        name: z.string().min(1),
        priceCny: z.number().int().positive(),
        summary: z.string().min(1),
      })
      .strict(),
    z
      .object({
        id: z.string().min(1),
        kind: z.literal('rental'),
        sport,
        name: z.string().min(1),
        priceLabel: z.string().min(1),
        summary: z.string().min(1),
      })
      .strict(),
    z
      .object({
        id: z.string().min(1),
        kind: z.literal('activity'),
        sport,
        name: z.string().min(1),
        schedule: z.string().min(1),
        venue: z.string().min(1),
      })
      .strict(),
  ]),
).min(1);

const familyMemberSchema = z
  .object({
    key: z.string().min(1),
    name: z.string().min(1),
    role: z.enum(['child', 'guardian']),
    managedBy: z.string().min(1).optional(),
    age: z.number().int().positive(),
    sex: z.string().min(1),
    sport,
    memberCode: z.string().regex(/^SH-\d{4}-\d{4}$/),
    weapon: z.string().optional(),
    hand: z.string().min(1),
    heightCm: z.number().int().positive(),
    weightKg: z.number().positive(),
    years: z.string().min(1),
    frequency: z.string().min(1),
    level: z.string().min(1),
    playStyle: z.string().optional(),
    stringTensionLbs: z.number().int().positive().optional(),
    mainRacket: z.string().optional(),
    homeVenue: z.string().optional(),
  })
  .strict();

export const familiesSchema = z.array(
  z
    .object({
      id: z.string().min(1),
      name: z.string().min(1),
      synthetic: z.literal(true),
      points: z.number().int().nonnegative(),
      members: z.array(familyMemberSchema).min(1),
    })
    .strict(),
).min(1);

export const demoSeedSchemas = {
  'venues.json': venuesSchema,
  'courts.json': courtsSchema,
  'coaches.json': coachesSchema,
  'gear-categories.json': gearCategoriesSchema,
  'gear-products.json': gearProductsSchema,
  'gear-specs.json': gearSpecsSchema,
  'strings.json': stringsSchema,
  'shuttles.json': shuttlesSchema,
  'events.json': eventsSchema,
  'rankings.json': rankingsSchema,
  'posts.json': postsSchema,
  'stores.json': storesSchema,
  'club-packages.json': clubPackagesSchema,
  'families.json': familiesSchema,
} as const;
