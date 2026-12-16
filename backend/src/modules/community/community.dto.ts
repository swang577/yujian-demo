import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const POST_TYPES = ['experience', 'guide', 'showoff', 'question'] as const;
export type PostType = (typeof POST_TYPES)[number];

const sportIdSchema = z.string().trim().regex(/^[a-z][a-z0-9_-]{0,39}$/);

export const createPostSchema = z
  .object({
    type: z.enum(POST_TYPES),
    sportId: sportIdSchema.nullable().optional(),
    title: z.string().trim().min(1).max(120).nullable().optional(),
    body: z.string().trim().min(1).max(5000),
    assetIds: z.array(z.uuid()).max(9).optional(),
    links: z
      .array(
        z
          .object({
            type: z.string().trim().min(1).max(64),
            id: z.string().trim().min(1).max(200),
          })
          .strict(),
      )
      .max(20)
      .optional(),
  })
  .strict();

export const createCommentSchema = z
  .object({
    body: z.string().trim().min(1).max(2000),
    parentCommentId: z.uuid().nullable().optional(),
  })
  .strict();

export const createReportSchema = z
  .object({
    targetKind: z.enum(['post', 'comment']),
    targetId: z.uuid(),
    reasonCode: z.string().trim().min(1).max(64),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export const pinSchema = z
  .object({
    sportId: sportIdSchema,
    postId: z.uuid(),
  })
  .strict();

export const decisionSchema = z
  .object({
    decision: z.enum(['approve', 'reject', 'remove']),
  })
  .strict();

export class CreatePostDto extends createZodDto(createPostSchema) {}
export class CreateCommentDto extends createZodDto(createCommentSchema) {}
export class CreateReportDto extends createZodDto(createReportSchema) {}
export class PinDto extends createZodDto(pinSchema) {}
export class DecisionDto extends createZodDto(decisionSchema) {}

export type CreatePostInput = z.infer<typeof createPostSchema>;
export type CreateCommentInput = z.infer<typeof createCommentSchema>;
export type CreateReportInput = z.infer<typeof createReportSchema>;
export type PinInput = z.infer<typeof pinSchema>;
export type DecisionInput = z.infer<typeof decisionSchema>;
