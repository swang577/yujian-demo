import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gearSpecsSchema, stringsSchema } from '../../contracts/seeds/demo';

let cached: Map<string, Record<string, number>> | null = null;

export function demoRadarBySlug(root = process.cwd()): Map<string, Record<string, number>> {
  if (cached) return cached;
  const directory = join(root, 'db', 'seeds', 'demo');
  const specs = gearSpecsSchema.parse(JSON.parse(readFileSync(join(directory, 'gear-specs.json'), 'utf8')));
  const strings = stringsSchema.parse(JSON.parse(readFileSync(join(directory, 'strings.json'), 'utf8')));
  const scores = new Map<string, Record<string, number>>();
  for (const product of specs.products) scores.set(product.productId, product.ratings);
  for (const row of strings) scores.set(row.id, row.ratings);
  cached = scores;
  return scores;
}

export function demoSeedAllowed(appEnv: string): boolean {
  return appEnv === 'local' || appEnv === 'sandbox';
}
