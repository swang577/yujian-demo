import { z } from 'zod';
import { ApiException } from '../../core/kernel/http/api.exception';

export function parseInput<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
  return parsed.data;
}

export function requireUuid(value: string): string {
  if (!z.uuid().safeParse(value).success) throw new ApiException(400, 'VALIDATION_FAILED');
  return value;
}
