import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const MAX_FEN = 10_000_000;

export const topUpSchema = z
  .object({
    amountFen: z.number().int().positive().max(MAX_FEN),
    note: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const cardAdjustmentSchema = z
  .object({
    amountFen: z
      .number()
      .int()
      .min(-MAX_FEN)
      .max(MAX_FEN)
      .refine((value) => value !== 0),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export class TopUpDto extends createZodDto(topUpSchema) {}
export class CardAdjustmentDto extends createZodDto(cardAdjustmentSchema) {}
