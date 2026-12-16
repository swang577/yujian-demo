import { z } from 'zod';

export const templatePingedSchema = z
  .object({
    noteId: z.uuid(),
    message: z.string().min(1).max(200),
  })
  .strict();

export type TemplatePinged = z.infer<typeof templatePingedSchema>;
