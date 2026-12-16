import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const createSessionSchema = z
  .object({
    activeMemberId: z.uuid().optional(),
    sportId: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_-]{0,39}$/)
      .optional(),
  })
  .strict();

export const createMessageSchema = z
  .object({
    content: z.string().trim().min(1).max(2000),
  })
  .strict();

export const citationSchema = z
  .object({
    productId: z.uuid(),
    fieldKey: z.string(),
    source: z.string(),
    snippet: z.string(),
  })
  .strict();

export const disclosureSchema = z
  .object({
    modelName: z.string(),
    filingNumber: z.string(),
    environmentLabel: z.string().nullable(),
  })
  .strict();

export const toolSchema = z
  .object({
    name: z.string(),
    descriptionZh: z.string(),
    inputSchema: z.record(z.string(), z.unknown()),
  })
  .strict();

export const sessionResponseSchema = z
  .object({
    id: z.uuid(),
    mode: z.enum(['standard', 'guardian_minor']),
    sportId: z.string().nullable(),
    activeMemberId: z.uuid().nullable(),
    tools: z.array(toolSchema),
    disclosure: disclosureSchema,
  })
  .strict();

export const messageResponseSchema = z
  .object({
    id: z.uuid(),
    role: z.enum(['user', 'assistant', 'system']),
    content: z.string(),
    citations: z.array(citationSchema).nullable(),
    disclosure: disclosureSchema.nullable(),
    createdAt: z.string(),
  })
  .strict();

export const messageListSchema = z
  .object({
    items: z.array(messageResponseSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export const reindexResponseSchema = z
  .object({
    indexed: z.number().int().nonnegative(),
  })
  .strict();

export class CreateSessionDto extends createZodDto(createSessionSchema) {}
export class CreateMessageDto extends createZodDto(createMessageSchema) {}

export type CreateSessionInput = z.infer<typeof createSessionSchema>;
export type CreateMessageInput = z.infer<typeof createMessageSchema>;
