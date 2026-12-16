import type { ZodType } from 'zod';
import { z } from 'zod';

export function openApiSchema(schema: ZodType): Record<string, unknown> {
  const document = z.toJSONSchema(schema) as Record<string, unknown>;
  delete document.$schema;
  return document;
}
