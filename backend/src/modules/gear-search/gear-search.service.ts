import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { gearProductPublishedSchema, gearProductUpdatedSchema } from '../../contracts/events/gear-catalog';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import type { AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { withTransaction } from '../../core/kernel/db/tx';
import type { DbClient } from '../../core/kernel/events/dispatch';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { currentIp } from '../../core/kernel/http/request-context';
import { manifest } from './gear-search.manifest';
import { gearReading } from './gear-search.pinyin';
import {
  SEARCH_SIMILARITY_MIN,
  SEARCH_WINDOW_MS,
  encodeCursor,
  formatScore,
  highlightName,
  parseSearchQuery,
  reindexAllowed,
  searchQuota,
} from './gear-search.policy';

const PUBLISHED = 'gear.product_published';
const UPDATED = 'gear.product_updated';

interface IndexSource {
  name_zh: string;
  name_en: string;
  brand_zh: string;
  brand_en: string;
  doc: string;
}

interface HitRow {
  id: string;
  name_zh: string;
  brand_name_zh: string;
  category_code: string;
  msrp_fen: number;
  score: string;
  epoch_ms: string;
}

@Injectable()
export class GearSearchService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.events.subscribe({
      id: 'gear-search.gear.product_published',
      moduleId: manifest.id,
      event: PUBLISHED,
      handle: (payload, _event, client) => this.onGearEvent(payload, client),
    });
    this.events.subscribe({
      id: 'gear-search.gear.product_updated',
      moduleId: manifest.id,
      event: UPDATED,
      handle: (payload, _event, client) => this.onGearEvent(payload, client),
    });
  }

  async search(raw: {
    q?: string;
    sportId?: string;
    categoryCode?: string;
    handedness?: string;
    minPriceFen?: string;
    maxPriceFen?: string;
    cursor?: string;
    limit?: string;
  }, user?: AuthenticatedUser) {
    const query = parseSearchQuery(raw);
    const quota = searchQuota(user, currentIp());
    await this.limits.hit(quota.key, quota.limit, SEARCH_WINDOW_MS, 'RATE_LIMITED');
    const cursor = query.cursor;
    const rows = await this.pool.query<HitRow>(
      `WITH matched AS (
         SELECT pr.id,
                pr.name_zh,
                b.name_zh AS brand_name_zh,
                c.code AS category_code,
                price.msrp_fen,
                floor(extract(epoch FROM pr.published_at) * 1000)::bigint AS epoch_ms,
                round(GREATEST(
                  CASE
                    WHEN $1 = '' THEN 0
                    WHEN d.search_vector @@ plainto_tsquery('simple', $1)
                      THEN ts_rank(d.search_vector, plainto_tsquery('simple', $1))
                    ELSE 0
                  END,
                  CASE WHEN $1 = '' THEN 0 ELSE similarity(lower(pr.name_zh), lower($1)) END,
                  CASE WHEN $1 = '' THEN 0 ELSE similarity(lower(b.name_zh), lower($1)) END,
                  CASE WHEN $1 = '' THEN 0 ELSE similarity(lower(b.name_en), lower($1)) END,
                  CASE WHEN $2 = '' THEN 0 ELSE similarity(lower(d.pinyin), lower($2)) END,
                  CASE WHEN $2 = '' THEN 0 ELSE similarity(lower(d.pinyin_initials), lower($2)) END,
                  CASE WHEN $1 = '' THEN 0 ELSE word_similarity(lower($1), lower(pr.name_zh)) END,
                  CASE WHEN $1 = '' THEN 0 ELSE word_similarity(lower($1), lower(b.name_zh)) END,
                  CASE WHEN $1 = '' THEN 0 ELSE word_similarity(lower($1), lower(b.name_en)) END,
                  CASE WHEN $2 = '' THEN 0 ELSE word_similarity(lower($2), lower(d.pinyin)) END,
                  CASE WHEN $2 = '' THEN 0 ELSE word_similarity(lower($2), lower(d.pinyin_initials)) END,
                  CASE
                    WHEN $2 <> '' AND (lower(d.pinyin) LIKE $2 || '%' OR lower(d.pinyin_initials) LIKE $2 || '%') THEN 0.95
                    ELSE 0
                  END
                )::numeric, 6) AS score
         FROM mod_gear_catalog.product pr
         JOIN mod_gear_catalog.brand b ON b.id = pr.brand_id
         JOIN mod_gear_catalog.category c ON c.id = pr.category_id
         JOIN mod_gear_catalog.product_search_doc d ON d.product_id = pr.id
         JOIN LATERAL (
           SELECT v.msrp_fen
           FROM mod_gear_catalog.product_variant v
           WHERE v.product_id = pr.id
             AND v.status = 'active'
             AND ($5::text IS NULL OR v.handedness::text = $5)
           ORDER BY CASE WHEN v.id = pr.default_variant_id THEN 0 ELSE 1 END, v.msrp_fen ASC
           LIMIT 1
         ) price ON true
         WHERE pr.status = 'published'
           AND (
             $1 = ''
             OR d.search_vector @@ plainto_tsquery('simple', $1)
             OR similarity(lower(pr.name_zh), lower($1)) >= $12
             OR similarity(lower(b.name_zh), lower($1)) >= $12
             OR similarity(lower(b.name_en), lower($1)) >= $12
             OR ($2 <> '' AND similarity(lower(d.pinyin), lower($2)) >= $12)
             OR ($2 <> '' AND similarity(lower(d.pinyin_initials), lower($2)) >= $12)
             OR word_similarity(lower($1), lower(pr.name_zh)) >= $12
             OR word_similarity(lower($1), lower(b.name_zh)) >= $12
             OR word_similarity(lower($1), lower(b.name_en)) >= $12
             OR ($2 <> '' AND word_similarity(lower($2), lower(d.pinyin)) >= $12)
             OR ($2 <> '' AND word_similarity(lower($2), lower(d.pinyin_initials)) >= $12)
             OR ($2 <> '' AND lower(d.pinyin) LIKE $2 || '%')
             OR ($2 <> '' AND lower(d.pinyin_initials) LIKE $2 || '%')
           )
           AND ($3::text IS NULL OR pr.sport_id = $3)
           AND ($4::text IS NULL OR c.code = $4)
           AND ($6::int IS NULL OR price.msrp_fen >= $6)
           AND ($7::int IS NULL OR price.msrp_fen <= $7)
       )
       SELECT id, name_zh, brand_name_zh, category_code, msrp_fen, score, epoch_ms::text AS epoch_ms
       FROM matched
       WHERE $8::numeric IS NULL
          OR score::numeric < $8::numeric
          OR (score::numeric = $8::numeric AND epoch_ms < $9::bigint)
          OR (score::numeric = $8::numeric AND epoch_ms = $9::bigint AND id < $10::uuid)
       ORDER BY score::numeric DESC, epoch_ms DESC, id DESC
       LIMIT $11`,
      [
        query.q,
        query.pinyinQ,
        query.sportId,
        query.categoryCode,
        query.handedness,
        query.minPriceFen,
        query.maxPriceFen,
        cursor?.score ?? null,
        cursor?.epochMs ?? null,
        cursor?.id ?? null,
        query.limit + 1,
        SEARCH_SIMILARITY_MIN,
      ],
    );
    const page = rows.rows.slice(0, query.limit);
    const last = page[page.length - 1];
    const nextCursor =
      rows.rows.length > query.limit && last ? encodeCursor(formatScore(last.score), last.epoch_ms, last.id) : null;
    return {
      items: page.map((row) => ({
        productId: row.id,
        nameZh: row.name_zh,
        brandNameZh: row.brand_name_zh,
        categoryCode: row.category_code,
        priceFen: row.msrp_fen,
        highlight: highlightName(row.name_zh, query.q),
      })),
      nextCursor,
    };
  }

  async reindexAll(actorId: string): Promise<{ indexed: number }> {
    if (!reindexAllowed(this.env.APP_ENV)) throw new ApiException(403, 'FORBIDDEN');
    const rows = await this.pool.query<{ id: string }>(
      `SELECT id FROM mod_gear_catalog.product WHERE status = 'published' ORDER BY published_at DESC NULLS LAST, id DESC`,
    );
    let indexed = 0;
    for (const row of rows.rows) {
      const wrote = await withTransaction(this.pool, (client) => this.reindexProduct(client, row.id));
      if (wrote) indexed += 1;
    }
    await this.audit.append({
      actorType: 'admin',
      actorId,
      action: 'gear.search_reindexed',
      targetType: 'gear_search',
      targetId: 'catalog',
      metadata: { indexed },
    });
    return { indexed };
  }

  private async onGearEvent(payload: unknown, client: DbClient): Promise<void> {
    const productId = readProductId(payload);
    if (!productId) throw new Error('gear-search event is missing productId');
    try {
      await this.reindexProduct(client as PoolClient, productId);
    } catch (error) {
      await this.recordFailure(productId, error);
      throw error;
    }
  }

  private async reindexProduct(client: PoolClient, productId: string): Promise<boolean> {
    const port = this.extensions.gearCatalogProducts();
    if (!port) return false;
    const product = await port.findById(productId, client);
    if (!product?.published) return false;
    const rows = await client.query<IndexSource>(
      `SELECT pr.name_zh, pr.name_en, b.name_zh AS brand_zh, b.name_en AS brand_en,
              concat_ws(' ', pr.slug, pr.name_zh, pr.name_en, pr.summary_zh, pr.summary_en,
                        b.slug, b.name_zh, b.name_en, c.code, c.name_zh, c.name_en) AS doc
       FROM mod_gear_catalog.product pr
       JOIN mod_gear_catalog.brand b ON b.id = pr.brand_id
       JOIN mod_gear_catalog.category c ON c.id = pr.category_id
       WHERE pr.id = $1 AND pr.status = 'published'`,
      [productId],
    );
    const source = rows.rows[0];
    if (!source) return false;
    const reading = gearReading([source.name_zh, source.name_en, source.brand_zh, source.brand_en]);
    await client.query(
      `INSERT INTO mod_gear_catalog.product_search_doc (product_id, search_vector, pinyin, pinyin_initials, updated_at)
       VALUES ($1, to_tsvector('simple', $2), $3, $4, now())
       ON CONFLICT (product_id) DO UPDATE
       SET search_vector = EXCLUDED.search_vector,
           pinyin = EXCLUDED.pinyin,
           pinyin_initials = EXCLUDED.pinyin_initials,
           updated_at = now()`,
      [productId, source.doc, reading.pinyin, reading.initials],
    );
    await this.auditJob(client, productId, 'succeeded', null);
    return true;
  }

  private async recordFailure(productId: string, error: unknown): Promise<void> {
    try {
      await this.auditJob(this.pool, productId, 'failed', errorText(error));
    } catch {
      return;
    }
  }

  private async auditJob(
    db: Pool | PoolClient,
    productId: string,
    status: 'succeeded' | 'failed',
    lastError: string | null,
  ): Promise<void> {
    await db.query(
      `INSERT INTO mod_gear_search.index_job (id, product_id, status, attempts, last_error, updated_at)
       VALUES (
         $1,
         $2,
         $3,
         COALESCE((SELECT max(attempts) FROM mod_gear_search.index_job WHERE product_id = $2), 0) + 1,
         $4,
         now()
       )`,
      [randomUUID(), productId, status, lastError],
    );
  }
}

function readProductId(payload: unknown): string | null {
  const published = gearProductPublishedSchema.safeParse(payload);
  if (published.success) return published.data.productId;
  const updated = gearProductUpdatedSchema.safeParse(payload);
  if (updated.success) return updated.data.productId;
  return null;
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : 'index failed';
  return message.slice(0, 500);
}
