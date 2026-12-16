import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { gearProductPublishedSchema } from '../../contracts/events/gear-catalog';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withTransaction } from '../../core/kernel/db/tx';
import type { DbClient } from '../../core/kernel/events/dispatch';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry, type GearCatalogProductRef } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { currentIp } from '../../core/kernel/http/request-context';
import type { ReplaceScoresInput, ScoreInput } from './gear-ratings.dto';
import { manifest } from './gear-ratings.manifest';
import { demoRadarBySlug, demoSeedAllowed } from './gear-ratings.seed';

const RADAR_LIMIT = 180;
const WRITE_LIMIT = 60;
const WINDOW_MS = 60_000;
const PRODUCT_PUBLISHED = 'gear.product_published';
const FAMILY_TOKEN = /^[a-z][a-z0-9_-]{0,39}$/;

interface DimensionSet {
  id: string;
  sportId: string;
  family: string;
  labels: string[];
  keys: string[];
}

interface StoredScore {
  key: string;
  score: number;
  source: string;
}

interface RadarScore {
  key: string;
  labelZh: string;
  score: number;
  source: string;
}

interface RatingRow {
  reviewStatus: string;
  publishedAt: Date | null;
  scores: StoredScore[];
}

type Queryable = Pool | PoolClient;

@Injectable()
export class GearRatingsService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.extensions.registerDemoCatalogSeed({
      id: manifest.id,
      apply: (client) => this.seedDemo(client),
    });
    this.events.subscribe({
      id: 'gear-ratings.gear.product_published',
      moduleId: manifest.id,
      event: PRODUCT_PUBLISHED,
      handle: async (payload, _event, client) => {
        await this.onProductPublished(payload, client);
      },
    });
  }

  async dimensions(sportId: string | undefined, family: string | undefined) {
    if (!sportId || !family || !FAMILY_TOKEN.test(sportId) || !FAMILY_TOKEN.test(family)) {
      throw new ApiException(400, 'VALIDATION_FAILED');
    }
    const set = await this.readDimensions(this.pool, sportId, family);
    if (!set) throw new ApiException(404, 'NOT_FOUND');
    return { sportId: set.sportId, family: set.family, labels: set.labels, keys: set.keys };
  }

  async radar(productId: string) {
    await this.limits.hit(`gear-ratings:radar:${currentIp()}`, RADAR_LIMIT, WINDOW_MS, 'RATE_LIMITED');
    const product = await this.publishedProduct(productId);
    const set = await this.readDimensions(this.pool, product.sportId, product.family ?? '');
    if (!set) throw new ApiException(404, 'RATINGS_NOT_APPLICABLE');
    const rating = await this.loadRating(this.pool, product.productId);
    if (!rating || rating.reviewStatus !== 'published') throw new ApiException(404, 'RATINGS_NOT_PUBLISHED');
    return {
      productId: product.productId,
      family: set.family,
      labels: set.labels,
      scores: presentScores(set, rating.scores),
    };
  }

  async replaceScores(actorId: string, productId: string, input: ReplaceScoresInput) {
    await this.limitWrite(actorId);
    const product = await this.existingProduct(productId);
    const set = await this.requireSet(product);
    assertScoreKeys(input.scores, set.keys);
    return withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO mod_gear_ratings.product_rating (product_id, dimension_set_id, review_status, published_at, updated_at)
         VALUES ($1, $2, 'draft', NULL, now())
         ON CONFLICT (product_id) DO UPDATE
         SET dimension_set_id = EXCLUDED.dimension_set_id,
             review_status = 'draft',
             published_at = NULL,
             updated_at = now()`,
        [product.productId, set.id],
      );
      await client.query(`DELETE FROM mod_gear_ratings.product_rating_score WHERE product_id = $1`, [product.productId]);
      await this.insertScores(client, product.productId, input.scores, 'draft');
      await this.events.publish('gear.ratings_updated', { productId: product.productId, occurredAt: new Date().toISOString() }, client);
      const rating = await this.loadRating(client, product.productId);
      return {
        productId: product.productId,
        family: set.family,
        reviewStatus: 'draft' as const,
        labels: set.labels,
        scores: presentScores(set, rating?.scores ?? []),
      };
    });
  }

  async publish(actorId: string, productId: string) {
    await this.limitWrite(actorId);
    const product = await this.existingProduct(productId);
    const set = await this.requireSet(product);
    return withTransaction(this.pool, async (client) => {
      const current = await this.loadRating(client, product.productId);
      if (!current) throw new ApiException(404, 'NOT_FOUND');
      const published = await client.query<{ published_at: Date }>(
        `UPDATE mod_gear_ratings.product_rating
         SET review_status = 'published', published_at = COALESCE(published_at, now()), updated_at = now()
         WHERE product_id = $1 AND review_status <> 'published'
         RETURNING published_at`,
        [product.productId],
      );
      if ((published.rowCount ?? 0) > 0) {
        await client.query(
          `UPDATE mod_gear_ratings.product_rating_score SET review_status = 'published' WHERE product_id = $1`,
          [product.productId],
        );
        await this.events.publish('gear.ratings_updated', { productId: product.productId, occurredAt: new Date().toISOString() }, client);
        await this.audit.append({
          actorType: 'admin',
          actorId,
          action: 'gear.ratings_published',
          targetType: 'gear_product',
          targetId: product.productId,
          metadata: { family: set.family, sportId: product.sportId },
          client,
        });
      }
      const rating = await this.loadRating(client, product.productId);
      return {
        productId: product.productId,
        family: set.family,
        reviewStatus: 'published' as const,
        publishedAt: iso(rating?.publishedAt ?? published.rows[0]?.published_at ?? new Date()),
        labels: set.labels,
        scores: presentScores(set, rating?.scores ?? []),
      };
    });
  }

  private async seedDemo(client: PoolClient): Promise<void> {
    if (!demoSeedAllowed(this.env.APP_ENV)) return;
    const port = this.extensions.gearCatalogProducts();
    if (!port) return;
    const demo = demoRadarBySlug();
    const products = await port.findBySlugs([...demo.keys()], client);
    for (const product of products) {
      if (!product.family) continue;
      const set = await this.readDimensions(client, product.sportId, product.family);
      const ratings = demo.get(product.slug);
      if (!set || !ratings) continue;
      const scores = mapDemoScores(set, ratings, product.slug);
      const existing = await client.query<{ score_count: number }>(
        `SELECT (SELECT count(*)::int FROM mod_gear_ratings.product_rating_score s WHERE s.product_id = r.product_id) AS score_count
         FROM mod_gear_ratings.product_rating r
         WHERE r.product_id = $1`,
        [product.productId],
      );
      const row = existing.rows[0];
      if (row && row.score_count > 0) continue;
      if (!row) {
        await client.query(
          `INSERT INTO mod_gear_ratings.product_rating (product_id, dimension_set_id, review_status, published_at, updated_at)
           VALUES ($1, $2, 'published', now(), now())`,
          [product.productId, set.id],
        );
      } else {
        await client.query(
          `UPDATE mod_gear_ratings.product_rating
           SET dimension_set_id = $2, review_status = 'published', published_at = COALESCE(published_at, now()), updated_at = now()
           WHERE product_id = $1`,
          [product.productId, set.id],
        );
      }
      await this.insertScores(
        client,
        product.productId,
        scores.map((score) => ({ key: score.key, score: score.score, source: 'seed_default' as const })),
        'published',
      );
      await this.events.publish('gear.ratings_updated', { productId: product.productId, occurredAt: new Date().toISOString() }, client);
      await this.audit.append({
        actorType: 'system',
        actorId: manifest.id,
        action: 'gear.ratings_published',
        targetType: 'gear_product',
        targetId: product.productId,
        metadata: { family: set.family, sportId: product.sportId, source: 'seed' },
        client,
      });
    }
  }

  private async onProductPublished(payload: unknown, client: DbClient): Promise<void> {
    const parsed = gearProductPublishedSchema.safeParse(payload);
    if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
    const port = this.extensions.gearCatalogProducts();
    if (!port) return;
    const product = await port.findById(parsed.data.productId, client as PoolClient);
    if (!product?.family) return;
    const set = await this.readDimensions(client as PoolClient, product.sportId, product.family);
    if (!set) return;
    await client.query(
      `INSERT INTO mod_gear_ratings.product_rating (product_id, dimension_set_id, review_status, updated_at)
       VALUES ($1, $2, 'draft', now())
       ON CONFLICT (product_id) DO NOTHING`,
      [product.productId, set.id],
    );
  }

  private async publishedProduct(productId: string): Promise<GearCatalogProductRef> {
    const product = await this.lookup(productId);
    if (!product?.published) throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
    return product;
  }

  private async existingProduct(productId: string): Promise<GearCatalogProductRef> {
    const product = await this.lookup(productId);
    if (!product) throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
    return product;
  }

  private async lookup(productId: string): Promise<GearCatalogProductRef | null> {
    if (!z.uuid().safeParse(productId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    const port = this.extensions.gearCatalogProducts();
    if (!port) throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
    return port.findById(productId);
  }

  private async requireSet(product: GearCatalogProductRef): Promise<DimensionSet> {
    if (!product.family) throw new ApiException(400, 'VALIDATION_FAILED');
    const set = await this.readDimensions(this.pool, product.sportId, product.family);
    if (!set) throw new ApiException(400, 'VALIDATION_FAILED');
    return set;
  }

  private async readDimensions(db: Queryable, sportId: string, family: string): Promise<DimensionSet | null> {
    const rows = await db.query<{ id: string; sport_id: string; family: string; labels_json: unknown; label_keys: string[] }>(
      `SELECT id, sport_id, family, labels_json, label_keys
       FROM mod_gear_ratings.dimension_set
       WHERE sport_id = $1 AND family = $2`,
      [sportId, family],
    );
    const row = rows.rows[0];
    if (!row) return null;
    const labels = stringList(row.labels_json);
    if (labels.length !== row.label_keys.length) throw new ApiException(500, 'INTERNAL_ERROR');
    return { id: row.id, sportId: row.sport_id, family: row.family, labels, keys: row.label_keys };
  }

  private async loadRating(db: Queryable, productId: string): Promise<RatingRow | null> {
    const rows = await db.query<{ review_status: string; published_at: Date | null }>(
      `SELECT review_status, published_at FROM mod_gear_ratings.product_rating WHERE product_id = $1`,
      [productId],
    );
    const row = rows.rows[0];
    if (!row) return null;
    const scores = await db.query<{ label_key: string; score: number; source: string }>(
      `SELECT label_key, score::int AS score, source
       FROM mod_gear_ratings.product_rating_score
       WHERE product_id = $1`,
      [productId],
    );
    return {
      reviewStatus: row.review_status,
      publishedAt: row.published_at,
      scores: scores.rows.map((score) => ({ key: score.label_key, score: score.score, source: score.source })),
    };
  }

  private async insertScores(
    client: PoolClient,
    productId: string,
    scores: readonly Pick<ScoreInput, 'key' | 'score' | 'source' | 'noteZh'>[],
    reviewStatus: 'draft' | 'published',
  ): Promise<void> {
    for (const score of scores) {
      await client.query(
        `INSERT INTO mod_gear_ratings.product_rating_score
          (id, product_id, label_key, score, source, note_zh, review_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [randomUUID(), productId, score.key, score.score, score.source, score.noteZh ?? null, reviewStatus],
      );
    }
  }

  private async limitWrite(actorId: string): Promise<void> {
    await this.limits.hit(`gear-ratings:write:${actorId}`, WRITE_LIMIT, WINDOW_MS, 'RATE_LIMITED');
  }
}

function assertScoreKeys(scores: readonly ScoreInput[], keys: readonly string[]): void {
  const allowed = new Set(keys);
  const seen = new Set<string>();
  for (const score of scores) {
    if (!allowed.has(score.key) || seen.has(score.key)) throw new ApiException(400, 'VALIDATION_FAILED');
    seen.add(score.key);
  }
}

function presentScores(set: DimensionSet, scores: readonly StoredScore[]): RadarScore[] {
  const byKey = new Map(scores.map((score) => [score.key, score]));
  const ordered: RadarScore[] = [];
  for (let index = 0; index < set.keys.length; index += 1) {
    const key = set.keys[index];
    const labelZh = set.labels[index];
    if (!key || !labelZh) continue;
    const score = byKey.get(key);
    if (!score) continue;
    ordered.push({ key, labelZh, score: score.score, source: score.source });
  }
  return ordered;
}

function mapDemoScores(set: DimensionSet, ratings: Record<string, number>, slug: string): { key: string; score: number }[] {
  const pairs: { key: string; score: number }[] = [];
  for (const [label, score] of Object.entries(ratings)) {
    const index = set.labels.indexOf(label);
    const key = index >= 0 ? set.keys[index] : undefined;
    if (!key || !Number.isInteger(score) || score < 0 || score > 100) {
      throw new Error(`demo radar label mismatch for ${slug}`);
    }
    pairs.push({ key, score });
  }
  return pairs;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw new ApiException(500, 'INTERNAL_ERROR');
  return value as string[];
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
