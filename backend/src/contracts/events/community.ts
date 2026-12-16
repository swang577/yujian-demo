import { z } from 'zod';

const occurredAt = z.iso.datetime();
const postType = z.enum(['experience', 'guide', 'showoff', 'question']);

export const communityPostPublishedSchema = z
  .object({
    postId: z.uuid(),
    authorAccountId: z.uuid(),
    sportId: z.string().nullable(),
    type: postType,
    occurredAt,
  })
  .strict();

export const communityPostRejectedSchema = z
  .object({
    postId: z.uuid(),
    authorAccountId: z.uuid(),
    reason: z.string().min(1),
    occurredAt,
  })
  .strict();

export const communityPostRemovedSchema = z
  .object({
    postId: z.uuid(),
    actorId: z.uuid(),
    occurredAt,
  })
  .strict();

export const communityCommentCreatedSchema = z
  .object({
    commentId: z.uuid(),
    postId: z.uuid(),
    authorAccountId: z.uuid(),
    occurredAt,
  })
  .strict();

export const communityReportCreatedSchema = z
  .object({
    reportId: z.uuid(),
    targetKind: z.enum(['post', 'comment']),
    targetId: z.uuid(),
    reporterAccountId: z.uuid(),
    reasonCode: z.string().min(1),
    occurredAt,
  })
  .strict();
