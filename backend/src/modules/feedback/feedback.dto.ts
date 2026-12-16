import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const STATUSES = ['new', 'in_progress', 'resolved', 'closed'] as const;

export const createFeedbackSchema = z
  .object({
    category: z.enum(['bug', 'suggestion', 'complaint', 'other']),
    message: z.string().trim().min(1).max(2000),
    appVersion: z.string().trim().min(1).max(40).optional(),
    platform: z.enum(['ios', 'android', 'web']).optional(),
  })
  .strict();

export const feedbackStatusSchema = z.object({ status: z.enum(STATUSES) }).strict();

export class CreateFeedbackDto extends createZodDto(createFeedbackSchema) {}
export class FeedbackStatusDto extends createZodDto(feedbackStatusSchema) {}
