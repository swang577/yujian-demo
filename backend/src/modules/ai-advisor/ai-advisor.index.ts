import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  EMBEDDING_DIMENSIONS,
  VECTOR_MIN,
  checksumOf,
  chunkProduct,
  isRelevant,
  latinQueryTokens,
  lexicalScore,
  likePatterns,
  type CatalogField,
  type ScoredChunk,
} from './ai-advisor.policy';

interface ProductSource {
  id: string;
  sport_id: string;
  status: string;
  name_zh: string;
  name_en: string;
  brand_zh: string;
  category_zh: string;
}

interface SpecSource {
  field_key: string;
  source: string;
  display_zh: string | null;
  value_json: unknown;
}

export async function indexPublishedProduct(input: {
  client: PoolClient;
  embed: (text: string) => Promise<number[]>;
  productId: string;
  force: boolean;
}): Promise<boolean> {
  const product = await loadProduct(input.client, input.productId);
  if (!product || product.status !== 'published') {
    await input.client.query('DELETE FROM mod_ai_advisor.embedding WHERE product_id = $1', [input.productId]);
    await input.client.query('DELETE FROM mod_ai_advisor.index_state WHERE product_id = $1', [input.productId]);
    return false;
  }
  const specs = await input.client.query<SpecSource>(
    `SELECT field_key, source::text AS source, display_zh, value_json
     FROM mod_gear_catalog.product_spec_value
     WHERE product_id = $1 AND review_status = 'published'
     ORDER BY field_key ASC`,
    [input.productId],
  );
  const chunks = chunkProduct({
    sportId: product.sport_id,
    title: `${product.name_zh} ${product.name_en}`.trim(),
    brand: product.brand_zh,
    category: product.category_zh,
    fields: specs.rows.map(specField),
  });
  const checksum = checksumOf(chunks);
  const state = await input.client.query<{ checksum: string }>(
    'SELECT checksum FROM mod_ai_advisor.index_state WHERE product_id = $1',
    [input.productId],
  );
  if (!input.force && state.rows[0]?.checksum === checksum) return false;
  const vectors: number[][] = [];
  for (const chunk of chunks) vectors.push(await input.embed(chunk.text));
  await input.client.query('DELETE FROM mod_ai_advisor.embedding WHERE product_id = $1', [input.productId]);
  for (const [index, chunk] of chunks.entries()) {
    const vector = vectors[index];
    if (!vector) continue;
    await input.client.query(
      `INSERT INTO mod_ai_advisor.embedding (id, product_id, chunk_index, chunk_text, embedding, updated_at)
       VALUES ($1, $2, $3, $4, $5::vector, now())`,
      [randomUUID(), input.productId, chunk.index, chunk.text, vectorLiteral(vector)],
    );
  }
  await input.client.query(
    `INSERT INTO mod_ai_advisor.index_state (product_id, checksum, indexed_at)
     VALUES ($1, $2, now())
     ON CONFLICT (product_id) DO UPDATE SET checksum = EXCLUDED.checksum, indexed_at = now()`,
    [input.productId, checksum],
  );
  return true;
}

export async function searchPublishedChunks(input: {
  pool: Pool;
  embed: (text: string) => Promise<number[]>;
  query: string;
  sportId: string | null;
  openSportIds: readonly string[];
}): Promise<ScoredChunk[]> {
  const patterns = likePatterns(input.query);
  const latin = latinQueryTokens(input.query);
  if (patterns.length === 0 && latin.length === 0 && input.query.trim().length === 0) return [];
  const vector = vectorLiteral(await input.embed(input.query));
  const rows = await input.pool.query<{
    product_id: string;
    sport_id: string;
    chunk_text: string;
    cosine: number;
  }>(
    `SELECT e.product_id, pr.sport_id, e.chunk_text,
            (1 - (e.embedding <=> $1::vector))::float8 AS cosine
     FROM mod_ai_advisor.embedding e
     JOIN mod_gear_catalog.product pr ON pr.id = e.product_id AND pr.status = 'published'
     WHERE (
         ($2::text IS NOT NULL AND pr.sport_id = $2)
         OR ($2::text IS NULL AND pr.sport_id = ANY($3::text[]))
       )
       AND (
         ($4::text[] IS NOT NULL AND e.chunk_text ILIKE ANY($4::text[]))
         OR (
           $6::text[] IS NOT NULL
           AND EXISTS (
             SELECT 1 FROM unnest($6::text[]) AS token
             WHERE e.chunk_text ~* ('\\m' || token || '\\M')
           )
         )
         OR (1 - (e.embedding <=> $1::vector)) >= $5
       )
     ORDER BY e.embedding <=> $1::vector
     LIMIT 40`,
    [vector, input.sportId, input.openSportIds, patterns.length > 0 ? patterns : null, VECTOR_MIN, latin.length > 0 ? latin : null],
  );
  return rows.rows
    .map((row) => ({
      productId: row.product_id,
      sportId: row.sport_id,
      chunkText: row.chunk_text,
      lexical: lexicalScore(input.query, row.chunk_text),
      cosine: Number(row.cosine),
    }))
    .filter((hit) => isRelevant(hit))
    .sort((left, right) => Math.max(right.lexical, right.cosine) - Math.max(left.lexical, left.cosine))
    .slice(0, 8);
}

export function assertEmbedding(vector: number[]): number[] {
  if (vector.length !== EMBEDDING_DIMENSIONS || vector.some((value) => !Number.isFinite(value))) {
    throw new Error('embedding dimension must be 1024');
  }
  return vector;
}

function vectorLiteral(values: number[]): string {
  assertEmbedding(values);
  return `[${values.join(',')}]`;
}

async function loadProduct(client: PoolClient, productId: string): Promise<ProductSource | null> {
  const rows = await client.query<ProductSource>(
    `SELECT pr.id, pr.sport_id, pr.status::text AS status, pr.name_zh, pr.name_en,
            b.name_zh AS brand_zh, c.name_zh AS category_zh
     FROM mod_gear_catalog.product pr
     JOIN mod_gear_catalog.brand b ON b.id = pr.brand_id
     JOIN mod_gear_catalog.category c ON c.id = pr.category_id
     WHERE pr.id = $1`,
    [productId],
  );
  return rows.rows[0] ?? null;
}

function specField(row: SpecSource): CatalogField {
  const snippet = row.display_zh && row.display_zh.trim().length > 0 ? row.display_zh : jsonText(row.value_json);
  return { fieldKey: row.field_key, source: row.source, snippet };
}

function jsonText(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value ?? '');
}
