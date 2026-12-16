import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry, type GearCatalogProductRef, type LinkTarget, type ReviewTarget } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { currentIp } from '../../core/kernel/http/request-context';
import { schemaErrors } from '../../core/sports/schema-validator';
import type { CreateProductInput, PatchProductInput, SpecInput, VariantInput } from './gear-catalog.dto';
import { importDemoCatalog } from './gear-catalog.import';
import {
  assertRacketSchema,
  assertSpecObject,
  assertStoredSchema,
  demoImportAllowed,
  isBadmintonRacket,
} from './gear-catalog.schema';

const LIST_LIMIT = 120;
const WRITE_LIMIT = 60;
const WINDOW_MS = 60_000;

interface CategoryRow {
  id: string;
  sport_id: string;
  code: string;
  name_zh: string;
  name_en: string;
  family: string | null;
  sort_order: number;
}

interface ProductRow {
  id: string;
  sport_id: string;
  category_id: string;
  category_code: string;
  brand_id: string;
  brand_slug: string;
  brand_name_zh: string;
  brand_name_en: string;
  slug: string;
  name_zh: string;
  name_en: string;
  summary_zh: string;
  summary_en: string;
  status: string;
  published_at: Date | null;
}

interface VariantRow {
  id: string;
  product_id: string;
  sku: string;
  size_label: string | null;
  handedness: string;
  msrp_fen: number;
  status: string;
}

interface SpecRow {
  product_id: string;
  schema_version: number;
  field_key: string;
  value_json: unknown;
  display_zh: string | null;
  source: string;
  review_status: string;
}

interface CatalogRefRow {
  id: string;
  sport_id: string;
  category_code: string;
  family: string | null;
  slug: string;
  status: string;
}

interface SchemaRow {
  id: string;
  category_id: string;
  version: number;
  json_schema: unknown;
  ui_schema: unknown;
  review_status: string;
  sport_id: string;
  code: string;
}

@Injectable()
export class GearCatalogService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.extensions.registerReviewTarget({
      targetType: 'gear_product',
      resolve: (id) => this.resolveReviewTarget(id),
      canVerifyPurchase: (userId, targetId, orderId) => this.canVerifyPurchase(userId, targetId, orderId),
    });
    this.extensions.registerLinkTarget({
      types: () => ['gear_product'],
      resolve: (_type, id) => this.resolveLinkTarget(id),
    });
    this.extensions.registerHomeTile({
      id: 'gear_featured',
      tiles: async () => [{ id: 'gear_featured', title: '装备精选' }],
    });
    this.extensions.registerGearCatalogProducts({
      findById: (productId, client) => this.findCatalogProduct(productId, client),
      findBySlugs: (slugs, client) => this.findCatalogProductsBySlug(slugs, client),
    });
  }

  async listProducts(query: { sportId?: string; categoryCode?: string; brandSlug?: string; cursor?: string; limit?: string }) {
    await this.limits.hit(`gear-catalog:list:${currentIp()}`, LIST_LIMIT, WINDOW_MS, 'RATE_LIMITED');
    const limit = parseLimit(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await this.pool.query<ProductRow & { cursor_at: string }>(
      `SELECT to_char(pr.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at, pr.id, pr.sport_id, pr.category_id, c.code AS category_code, pr.brand_id,
              b.slug AS brand_slug, b.name_zh AS brand_name_zh, b.name_en AS brand_name_en,
              pr.slug, pr.name_zh, pr.name_en, pr.summary_zh, pr.summary_en, pr.status::text AS status, pr.published_at
       FROM mod_gear_catalog.product pr
       JOIN mod_gear_catalog.category c ON c.id = pr.category_id
       JOIN mod_gear_catalog.brand b ON b.id = pr.brand_id
       WHERE pr.status = 'published'
         AND ($1::text IS NULL OR pr.sport_id = $1)
         AND ($2::text IS NULL OR c.code = $2)
         AND ($3::text IS NULL OR b.slug = $3)
         AND ($4::timestamptz IS NULL OR (pr.published_at, pr.id) < ($4::timestamptz, $5::uuid))
       ORDER BY pr.published_at DESC, pr.id DESC
       LIMIT $6`,
      [emptyToNull(query.sportId), emptyToNull(query.categoryCode), emptyToNull(query.brandSlug), cursor?.publishedAt ?? null, cursor?.id ?? null, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    const variants = await this.variantsFor(page.map((row) => row.id), true);
    const items = page.map((row) => this.toPublicProduct(row, variants.get(row.id) ?? [], [], [], null));
    const last = page[page.length - 1];
    const nextCursor = rows.rows.length > limit && last?.published_at ? encodeCursor(last.cursor_at, last.id) : null;
    return { items, nextCursor };
  }

  async getProduct(productId: string) {
    if (!z.uuid().safeParse(productId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    const product = await this.findProduct(productId);
    if (!product || product.status !== 'published') throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
    return this.present(product, true);
  }

  async listCategories(sportId: string | undefined) {
    if (!sportId || sportId.length > 40) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await this.pool.query<CategoryRow>(
      `SELECT id, sport_id, code, name_zh, name_en, family, sort_order
       FROM mod_gear_catalog.category WHERE sport_id = $1 ORDER BY sort_order ASC, code ASC`,
      [sportId],
    );
    const schemas = await this.latestSchemas(rows.rows.map((row) => row.id));
    return {
      items: rows.rows.map((row) => {
        const schema = schemas.get(row.id);
        return {
          id: row.id,
          sportId: row.sport_id,
          code: row.code,
          nameZh: row.name_zh,
          nameEn: row.name_en,
          family: row.family,
          sortOrder: row.sort_order,
          publishedSchema: schema ? { version: schema.version, jsonSchema: schema.json_schema } : null,
        };
      }),
    };
  }

  async listBrands() {
    const rows = await this.pool.query<{ id: string; slug: string; name_zh: string; name_en: string; country: string | null }>(
      `SELECT id, slug, name_zh, name_en, country FROM mod_gear_catalog.brand ORDER BY slug ASC`,
    );
    return {
      items: rows.rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        nameZh: row.name_zh,
        nameEn: row.name_en,
        country: row.country,
      })),
    };
  }

  async createBrand(actorId: string, input: { slug: string; nameZh: string; nameEn: string; country?: string | null }) {
    await this.limitWrite(actorId);
    try {
      const id = randomUUID();
      await this.pool.query(
        `INSERT INTO mod_gear_catalog.brand (id, slug, name_zh, name_en, country) VALUES ($1, $2, $3, $4, $5)`,
        [id, input.slug, input.nameZh, input.nameEn, input.country ?? null],
      );
      return { id, slug: input.slug, nameZh: input.nameZh, nameEn: input.nameEn, country: input.country ?? null };
    } catch (error) {
      if (pgCode(error) === '23505') throw new ApiException(409, 'CONFLICT');
      throw error;
    }
  }

  async createCategory(
    actorId: string,
    input: { sportId: string; code: string; nameZh: string; nameEn: string; family?: string | null; sortOrder?: number },
  ) {
    await this.limitWrite(actorId);
    await this.requireSport(input.sportId);
    try {
      const id = randomUUID();
      await this.pool.query(
        `INSERT INTO mod_gear_catalog.category (id, sport_id, code, name_zh, name_en, family, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, input.sportId, input.code, input.nameZh, input.nameEn, input.family ?? null, input.sortOrder ?? 0],
      );
      return { id, sportId: input.sportId, code: input.code, nameZh: input.nameZh, nameEn: input.nameEn, family: input.family ?? null };
    } catch (error) {
      if (pgCode(error) === '23505') throw new ApiException(409, 'CONFLICT');
      throw error;
    }
  }

  async createSchema(actorId: string, categoryId: string, input: { jsonSchema: Record<string, unknown>; uiSchema?: Record<string, unknown> | null }) {
    await this.limitWrite(actorId);
    if (!z.uuid().safeParse(categoryId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    assertStoredSchema(input.jsonSchema);
    return withTransaction(this.pool, async (client) => {
      const category = await this.requireCategory(client, categoryId);
      const next = await client.query<{ version: number }>(
        `SELECT COALESCE(MAX(version), 0)::int AS version FROM mod_gear_catalog.category_spec_schema WHERE category_id = $1`,
        [categoryId],
      );
      const version = (next.rows[0]?.version ?? 0) + 1;
      const id = randomUUID();
      await client.query(
        `INSERT INTO mod_gear_catalog.category_spec_schema
          (id, category_id, version, json_schema, ui_schema, review_status, created_by)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, 'draft', $6)`,
        [id, categoryId, version, JSON.stringify(input.jsonSchema), input.uiSchema ? JSON.stringify(input.uiSchema) : null, actorId],
      );
      return { id, categoryId, sportId: category.sport_id, version, reviewStatus: 'draft' as const };
    });
  }

  async updateSchema(
    actorId: string,
    categoryId: string,
    input: { schemaId: string; jsonSchema: Record<string, unknown>; uiSchema?: Record<string, unknown> | null },
  ) {
    await this.limitWrite(actorId);
    if (!z.uuid().safeParse(categoryId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    assertStoredSchema(input.jsonSchema);
    const updated = await this.pool.query<{ id: string; version: number; review_status: string }>(
      `UPDATE mod_gear_catalog.category_spec_schema
       SET json_schema = $3::jsonb, ui_schema = $4::jsonb
       WHERE id = $1 AND category_id = $2 AND review_status = 'draft'
       RETURNING id, version, review_status::text AS review_status`,
      [input.schemaId, categoryId, JSON.stringify(input.jsonSchema), input.uiSchema ? JSON.stringify(input.uiSchema) : null],
    );
    const row = updated.rows[0];
    if (!row) {
      const existing = await this.pool.query<{ review_status: string }>(
        `SELECT review_status::text AS review_status FROM mod_gear_catalog.category_spec_schema WHERE id = $1 AND category_id = $2`,
        [input.schemaId, categoryId],
      );
      if (existing.rows[0]?.review_status === 'published') throw new ApiException(409, 'CONFLICT');
      throw new ApiException(404, 'NOT_FOUND');
    }
    return { id: row.id, categoryId, version: row.version, reviewStatus: 'draft' as const };
  }

  async publishSchema(actorId: string, schemaId: string) {
    await this.limitWrite(actorId);
    if (!z.uuid().safeParse(schemaId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return withTransaction(this.pool, async (client) => {
      const rows = await client.query<SchemaRow>(
        `SELECT s.id, s.category_id, s.version, s.json_schema, s.ui_schema, s.review_status::text AS review_status,
                c.sport_id, c.code
         FROM mod_gear_catalog.category_spec_schema s
         JOIN mod_gear_catalog.category c ON c.id = s.category_id
         WHERE s.id = $1`,
        [schemaId],
      );
      const row = rows.rows[0];
      if (!row) throw new ApiException(404, 'NOT_FOUND');
      if (isBadmintonRacket(row.sport_id, row.code)) assertRacketSchema(row.json_schema);
      if (row.review_status === 'published') {
        return { id: row.id, categoryId: row.category_id, sportId: row.sport_id, version: row.version, reviewStatus: 'published' as const };
      }
      await client.query(
        `UPDATE mod_gear_catalog.category_spec_schema
         SET review_status = 'published', published_at = now()
         WHERE id = $1 AND review_status <> 'published'`,
        [schemaId],
      );
      const occurredAt = new Date().toISOString();
      await this.events.publish(
        'gear.category_schema_updated',
        { categoryId: row.category_id, sportId: row.sport_id, version: row.version, occurredAt },
        client,
      );
      await this.audit.append({
        actorType: 'admin',
        actorId,
        action: 'gear.schema_published',
        targetType: 'gear_schema',
        targetId: schemaId,
        metadata: { categoryId: row.category_id, version: row.version },
        client,
      });
      return { id: row.id, categoryId: row.category_id, sportId: row.sport_id, version: row.version, reviewStatus: 'published' as const };
    });
  }

  async createProduct(actorId: string, input: CreateProductInput) {
    await this.limitWrite(actorId);
    return withTransaction(this.pool, async (client) => {
      await this.requireSport(input.sportId, client);
      const category = await this.requireCategory(client, input.categoryId);
      if (category.sport_id !== input.sportId) throw new ApiException(404, 'GEAR_CATEGORY_UNKNOWN');
      await this.requireBrand(client, input.brandId);
      const schema = await this.latestPublished(client, category.id);
      if ((input.specs?.length ?? 0) > 0 && !schema) throw new ApiException(422, 'GEAR_SCHEMA_INVALID');
      this.assertProductFacts(category, schema, input.specs ?? [], input.variants);
      const id = randomUUID();
      try {
        await client.query(
          `INSERT INTO mod_gear_catalog.product
            (id, sport_id, category_id, brand_id, slug, name_zh, name_en, summary_zh, summary_en, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'draft')`,
          [id, input.sportId, input.categoryId, input.brandId, input.slug, input.nameZh, input.nameEn, input.summaryZh ?? '', input.summaryEn ?? ''],
        );
      } catch (error) {
        if (pgCode(error) === '23505') throw new ApiException(409, 'CONFLICT');
        throw error;
      }
      const variantId = await this.writeVariants(client, id, input.variants);
      await client.query(`UPDATE mod_gear_catalog.product SET default_variant_id = $2 WHERE id = $1`, [id, variantId]);
      if (input.specs?.length && schema) await this.writeSpecs(client, id, schema.version, input.specs);
      if (input.mediaAssetIds?.length) await this.writeMedia(client, id, input.mediaAssetIds);
      const product = await this.findProduct(id, client);
      if (!product) throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
      return this.present(product, false, client);
    });
  }

  async updateProduct(actorId: string, productId: string, input: PatchProductInput) {
    await this.limitWrite(actorId);
    if (!z.uuid().safeParse(productId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return withTransaction(this.pool, async (client) => {
      const current = await this.findProduct(productId, client);
      if (!current) throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
      const categoryId = input.categoryId ?? current.category_id;
      const category = await this.requireCategory(client, categoryId);
      if (input.categoryId && category.sport_id !== current.sport_id) throw new ApiException(404, 'GEAR_CATEGORY_UNKNOWN');
      if (input.brandId) await this.requireBrand(client, input.brandId);
      const schema = await this.latestPublished(client, category.id);
      if ((input.specs?.length ?? 0) > 0 && !schema) throw new ApiException(422, 'GEAR_SCHEMA_INVALID');
      const variants = input.variants ?? (await this.variantInputs(client, productId));
      const specs = input.specs ?? [];
      if (input.specs || input.variants || input.categoryId) {
        const merged = await this.mergeSpecs(client, productId, schema?.version ?? null, specs);
        this.assertProductFacts(category, schema, merged, variants);
      }
      await client.query(
        `UPDATE mod_gear_catalog.product
         SET name_zh = COALESCE($2, name_zh), name_en = COALESCE($3, name_en),
             summary_zh = COALESCE($4, summary_zh), summary_en = COALESCE($5, summary_en),
             brand_id = COALESCE($6, brand_id), category_id = $7, updated_at = now()
         WHERE id = $1`,
        [productId, input.nameZh ?? null, input.nameEn ?? null, input.summaryZh ?? null, input.summaryEn ?? null, input.brandId ?? null, categoryId],
      );
      if (input.variants) {
        const variantId = await this.writeVariants(client, productId, input.variants);
        await client.query(`UPDATE mod_gear_catalog.product SET default_variant_id = COALESCE(default_variant_id, $2) WHERE id = $1`, [
          productId,
          variantId,
        ]);
      }
      if (input.specs?.length && schema) await this.writeSpecs(client, productId, schema.version, input.specs);
      if (input.mediaAssetIds) await this.writeMedia(client, productId, input.mediaAssetIds);
      if (current.status === 'published') {
        const changedFields = Object.keys(input);
        await this.events.publish(
          'gear.product_updated',
          { productId, changedFields, occurredAt: new Date().toISOString() },
          client,
        );
        await client.query(`SELECT mod_gear_catalog.refresh_search_doc($1)`, [productId]);
      }
      const product = await this.findProduct(productId, client);
      if (!product) throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
      return this.present(product, false, client);
    });
  }

  async publishProduct(actorId: string, productId: string) {
    await this.limitWrite(actorId);
    if (!z.uuid().safeParse(productId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return withTransaction(this.pool, async (client) => {
      const current = await this.findProduct(productId, client);
      if (!current) throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
      const category = await this.requireCategory(client, current.category_id);
      const schema = await this.latestPublished(client, category.id);
      const specs = await this.mergeSpecs(client, productId, schema?.version ?? null, []);
      const variants = await this.variantInputs(client, productId);
      this.assertProductFacts(category, schema, specs, variants);
      const published = await client.query(
        `UPDATE mod_gear_catalog.product
         SET status = 'published', published_at = COALESCE(published_at, now()), updated_at = now()
         WHERE id = $1 AND status <> 'published'
         RETURNING id`,
        [productId],
      );
      if ((published.rowCount ?? 0) > 0) {
        await client.query(`SELECT mod_gear_catalog.refresh_search_doc($1)`, [productId]);
        await this.events.publish(
          'gear.product_published',
          { productId, sportId: current.sport_id, categoryCode: category.code, occurredAt: new Date().toISOString() },
          client,
        );
        await this.audit.append({
          actorType: 'admin',
          actorId,
          action: 'gear.product_published',
          targetType: 'gear_product',
          targetId: productId,
          metadata: { sportId: current.sport_id, categoryCode: category.code },
          client,
        });
      }
      const product = await this.findProduct(productId, client);
      if (!product) throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
      return this.present(product, false, client);
    });
  }

  async importDemo(actorId: string) {
    await this.limitWrite(actorId);
    if (!demoImportAllowed(this.env.APP_ENV)) throw new ApiException(403, 'FORBIDDEN');
    return withTransaction(this.pool, async (client) => {
      const imported = await importDemoCatalog(client);
      for (const productId of imported.publishedProductIds) {
        const product = await this.findProduct(productId, client);
        if (!product) continue;
        await this.events.publish(
          'gear.product_published',
          {
            productId,
            sportId: product.sport_id,
            categoryCode: product.category_code,
            occurredAt: new Date().toISOString(),
          },
          client,
        );
      }
      for (const hook of this.extensions.demoCatalogSeeds()) {
        await hook.apply(client);
      }
      await this.audit.append({
        actorType: 'admin',
        actorId,
        action: 'gear.demo_imported',
        targetType: 'gear_catalog',
        targetId: 'demo',
        metadata: { ...imported.counts },
        client,
      });
      return imported.counts;
    });
  }

  async findCatalogProduct(productId: string, client?: Pool | PoolClient): Promise<GearCatalogProductRef | null> {
    if (!z.uuid().safeParse(productId).success) return null;
    const db = client ?? this.pool;
    const rows = await db.query<CatalogRefRow>(
      `SELECT pr.id, pr.sport_id, c.code AS category_code, c.family, pr.slug, pr.status::text AS status
       FROM mod_gear_catalog.product pr
       JOIN mod_gear_catalog.category c ON c.id = pr.category_id
       WHERE pr.id = $1`,
      [productId],
    );
    const row = rows.rows[0];
    return row ? toCatalogRef(row) : null;
  }

  async findCatalogProductsBySlug(slugs: readonly string[], client?: Pool | PoolClient): Promise<GearCatalogProductRef[]> {
    if (slugs.length === 0) return [];
    const db = client ?? this.pool;
    const rows = await db.query<CatalogRefRow>(
      `SELECT pr.id, pr.sport_id, c.code AS category_code, c.family, pr.slug, pr.status::text AS status
       FROM mod_gear_catalog.product pr
       JOIN mod_gear_catalog.category c ON c.id = pr.category_id
       WHERE pr.slug = ANY($1::text[])`,
      [slugs],
    );
    return rows.rows.map(toCatalogRef);
  }

  private async resolveReviewTarget(id: string): Promise<ReviewTarget | null> {
    const product = await this.publicIdentity(id);
    if (!product) return null;
    return {
      type: 'gear_product',
      id: product.id,
      title: product.name_zh,
      sportId: product.sport_id,
      categoryCode: product.category_code,
      thumbnailAssetId: product.thumbnail ?? undefined,
    };
  }

  private async resolveLinkTarget(id: string): Promise<LinkTarget | null> {
    const product = await this.publicIdentity(id);
    if (!product) return null;
    return {
      titleZh: product.name_zh,
      titleEn: product.name_en,
      sportId: product.sport_id,
      thumbnailAssetId: product.thumbnail ?? undefined,
      deepLink: `/gear/products/${product.id}`,
    };
  }

  private async canVerifyPurchase(userId: string, targetId: string, orderId: string): Promise<boolean> {
    if (!z.uuid().safeParse(userId).success || !z.uuid().safeParse(targetId).success || !z.uuid().safeParse(orderId).success) return false;
    const rows = await this.pool.query(
      `SELECT 1
       FROM core_commerce.order_line line
       JOIN core_commerce."order" ord ON ord.id = line.order_id
       WHERE ord.id = $1 AND ord.buyer_user_id = $2
         AND (
           line.ref_id = $3
           OR line.metadata->>'productId' = $3
           OR line.metadata->>'gearProductId' = $3
         )
       LIMIT 1`,
      [orderId, userId, targetId],
    );
    return (rows.rowCount ?? 0) > 0;
  }

  private async publicIdentity(id: string): Promise<(ProductRow & { thumbnail: string | null }) | null> {
    if (!z.uuid().safeParse(id).success) return null;
    const product = await this.findProduct(id);
    if (!product || product.status !== 'published') return null;
    const media = await this.mediaFor([id]);
    return { ...product, thumbnail: media.get(id)?.[0] ?? null };
  }

  private assertProductFacts(
    category: CategoryRow,
    schema: { version: number; json_schema: unknown } | null,
    specs: SpecInput[],
    variants: VariantInput[],
  ): void {
    if (isBadmintonRacket(category.sport_id, category.code)) {
      if (!schema) throw new ApiException(422, 'GEAR_SCHEMA_INVALID');
      assertRacketSchema(schema.json_schema);
    }
    if (!schema) return;
    const object = Object.fromEntries(specs.map((spec) => [spec.key, spec.value]));
    assertSpecObject(schema.json_schema, object);
    if (variantIssues(schema.json_schema, variants)) throw new ApiException(422, 'GEAR_SCHEMA_INVALID');
  }

  private async present(product: ProductRow, publishedOnly: boolean, client?: Pool | PoolClient) {
    const db = client ?? this.pool;
    const variants = await this.variantsFor([product.id], publishedOnly, db);
    const schema = await this.latestPublished(db, product.category_id);
    const specs = await db.query<SpecRow>(
      `SELECT product_id, schema_version, field_key, value_json, display_zh, source::text AS source, review_status::text AS review_status
       FROM mod_gear_catalog.product_spec_value
       WHERE product_id = $1
         AND ($2::int IS NULL OR schema_version = $2)
         AND ($3::boolean = false OR review_status = 'published')
       ORDER BY field_key ASC`,
      [product.id, schema?.version ?? null, publishedOnly],
    );
    const media = publishedOnly ? await this.mediaFor([product.id], db) : await this.linkedMedia([product.id], db);
    return this.toPublicProduct(
      product,
      variants.get(product.id) ?? [],
      specs.rows,
      media.get(product.id) ?? [],
      schema?.version ?? null,
      !publishedOnly,
    );
  }

  private toPublicProduct(
    product: ProductRow,
    variants: VariantRow[],
    specs: SpecRow[],
    mediaAssetIds: string[],
    schemaVersion: number | null,
    includeReview = false,
  ) {
    return {
      id: product.id,
      slug: product.slug,
      sportId: product.sport_id,
      categoryCode: product.category_code,
      brand: { slug: product.brand_slug, nameZh: product.brand_name_zh, nameEn: product.brand_name_en },
      nameZh: product.name_zh,
      nameEn: product.name_en,
      summaryZh: product.summary_zh,
      summaryEn: product.summary_en,
      ...(includeReview ? { status: product.status } : {}),
      schemaVersion,
      variants: variants.map((variant) => ({
        id: variant.id,
        sku: variant.sku,
        sizeLabel: variant.size_label,
        handedness: variant.handedness,
        msrpFen: variant.msrp_fen,
      })),
      specs: specs.map((spec) => ({
        key: spec.field_key,
        value: spec.value_json,
        displayZh: spec.display_zh,
        source: spec.source,
        ...(includeReview ? { reviewStatus: spec.review_status } : {}),
      })),
      mediaAssetIds,
    };
  }

  private async findProduct(id: string, client?: Pool | PoolClient): Promise<ProductRow | null> {
    const db = client ?? this.pool;
    const rows = await db.query<ProductRow>(
      `SELECT pr.id, pr.sport_id, pr.category_id, c.code AS category_code, pr.brand_id,
              b.slug AS brand_slug, b.name_zh AS brand_name_zh, b.name_en AS brand_name_en,
              pr.slug, pr.name_zh, pr.name_en, pr.summary_zh, pr.summary_en, pr.status::text AS status, pr.published_at
       FROM mod_gear_catalog.product pr
       JOIN mod_gear_catalog.category c ON c.id = pr.category_id
       JOIN mod_gear_catalog.brand b ON b.id = pr.brand_id
       WHERE pr.id = $1`,
      [id],
    );
    return rows.rows[0] ?? null;
  }

  private async variantsFor(productIds: string[], activeOnly: boolean, client?: Pool | PoolClient): Promise<Map<string, VariantRow[]>> {
    const map = new Map<string, VariantRow[]>();
    if (productIds.length === 0) return map;
    const db = client ?? this.pool;
    const rows = await db.query<VariantRow>(
      `SELECT id, product_id, sku, size_label, handedness::text AS handedness, msrp_fen, status::text AS status
       FROM mod_gear_catalog.product_variant
       WHERE product_id = ANY($1::uuid[]) AND ($2::boolean = false OR status = 'active')
       ORDER BY sku ASC`,
      [productIds, activeOnly],
    );
    for (const row of rows.rows) {
      const list = map.get(row.product_id) ?? [];
      list.push(row);
      map.set(row.product_id, list);
    }
    return map;
  }

  private async variantInputs(client: Pool | PoolClient, productId: string): Promise<VariantInput[]> {
    const rows = await this.variantsFor([productId], false, client);
    return (rows.get(productId) ?? []).map((variant) => ({
      sku: variant.sku,
      sizeLabel: variant.size_label,
      handedness: variant.handedness as VariantInput['handedness'],
      msrpFen: variant.msrp_fen,
    }));
  }

  private async writeVariants(client: PoolClient, productId: string, variants: VariantInput[]): Promise<string> {
    let first: string | null = null;
    for (const variant of variants) {
      try {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO mod_gear_catalog.product_variant (id, product_id, sku, size_label, handedness, msrp_fen, barcode)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (sku) DO UPDATE
           SET size_label = EXCLUDED.size_label, handedness = EXCLUDED.handedness, msrp_fen = EXCLUDED.msrp_fen, barcode = EXCLUDED.barcode
           WHERE mod_gear_catalog.product_variant.product_id = EXCLUDED.product_id
           RETURNING id`,
          [randomUUID(), productId, variant.sku, variant.sizeLabel ?? null, variant.handedness ?? 'na', variant.msrpFen, variant.barcode ?? null],
        );
        const variantId = inserted.rows[0]?.id;
        if (!variantId) throw new ApiException(409, 'CONFLICT');
        first ??= variantId;
      } catch (error) {
        if (error instanceof ApiException) throw error;
        if (pgCode(error) === '23505') throw new ApiException(409, 'CONFLICT');
        throw error;
      }
    }
    if (!first) throw new ApiException(400, 'VALIDATION_FAILED');
    return first;
  }

  private async mergeSpecs(client: Pool | PoolClient, productId: string, version: number | null, incoming: SpecInput[]): Promise<SpecInput[]> {
    if (!version) return incoming;
    const rows = await client.query<SpecRow>(
      `SELECT product_id, schema_version, field_key, value_json, display_zh, source::text AS source, review_status::text AS review_status
       FROM mod_gear_catalog.product_spec_value WHERE product_id = $1 AND schema_version = $2`,
      [productId, version],
    );
    const merged = new Map<string, SpecInput>();
    for (const row of rows.rows) {
      merged.set(row.field_key, {
        key: row.field_key,
        value: row.value_json,
        displayZh: row.display_zh,
        source: row.source as SpecInput['source'],
        reviewStatus: row.review_status as SpecInput['reviewStatus'],
      });
    }
    for (const spec of incoming) merged.set(spec.key, spec);
    return [...merged.values()];
  }

  private async writeSpecs(client: PoolClient, productId: string, version: number, specs: SpecInput[]): Promise<void> {
    for (const spec of specs) {
      await client.query(
        `INSERT INTO mod_gear_catalog.product_spec_value
          (id, product_id, schema_version, field_key, value_json, display_zh, source, review_status)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
         ON CONFLICT (product_id, field_key, schema_version) DO UPDATE
         SET value_json = EXCLUDED.value_json, display_zh = EXCLUDED.display_zh, source = EXCLUDED.source,
             review_status = EXCLUDED.review_status, updated_at = now()`,
        [
          randomUUID(),
          productId,
          version,
          spec.key,
          JSON.stringify(spec.value),
          spec.displayZh ?? null,
          spec.source,
          spec.reviewStatus ?? 'draft',
        ],
      );
    }
  }

  private async writeMedia(client: PoolClient, productId: string, assetIds: string[]): Promise<void> {
    await client.query(`DELETE FROM mod_gear_catalog.product_media WHERE product_id = $1`, [productId]);
    for (const [index, assetId] of assetIds.entries()) {
      const asset = await client.query<{ purpose: string; status: string }>(
        `SELECT purpose::text AS purpose, status::text AS status FROM core_media.asset WHERE id = $1`,
        [assetId],
      );
      const row = asset.rows[0];
      if (!row || row.purpose !== 'gear' || row.status !== 'usable') throw new ApiException(409, 'ASSET_NOT_USABLE');
      await client.query(`INSERT INTO mod_gear_catalog.product_media (product_id, asset_id, sort_order) VALUES ($1, $2, $3)`, [
        productId,
        assetId,
        index,
      ]);
    }
  }

  private async mediaFor(productIds: string[], client?: Pool | PoolClient): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (productIds.length === 0) return map;
    const db = client ?? this.pool;
    const rows = await db.query<{ product_id: string; asset_id: string }>(
      `SELECT pm.product_id, pm.asset_id
       FROM mod_gear_catalog.product_media pm
       JOIN core_media.asset asset ON asset.id = pm.asset_id
       WHERE pm.product_id = ANY($1::uuid[]) AND asset.purpose = 'gear' AND asset.status = 'usable'
       ORDER BY pm.sort_order ASC`,
      [productIds],
    );
    for (const row of rows.rows) {
      const list = map.get(row.product_id) ?? [];
      list.push(row.asset_id);
      map.set(row.product_id, list);
    }
    return map;
  }

  private async linkedMedia(productIds: string[], client?: Pool | PoolClient): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (productIds.length === 0) return map;
    const db = client ?? this.pool;
    const rows = await db.query<{ product_id: string; asset_id: string }>(
      `SELECT product_id, asset_id FROM mod_gear_catalog.product_media
       WHERE product_id = ANY($1::uuid[]) ORDER BY sort_order ASC`,
      [productIds],
    );
    for (const row of rows.rows) {
      const list = map.get(row.product_id) ?? [];
      list.push(row.asset_id);
      map.set(row.product_id, list);
    }
    return map;
  }

  private async latestPublished(client: Pool | PoolClient, categoryId: string): Promise<{ version: number; json_schema: unknown } | null> {
    const rows = await client.query<{ version: number; json_schema: unknown }>(
      `SELECT version, json_schema FROM mod_gear_catalog.category_spec_schema
       WHERE category_id = $1 AND review_status = 'published'
       ORDER BY version DESC LIMIT 1`,
      [categoryId],
    );
    return rows.rows[0] ?? null;
  }

  private async latestSchemas(categoryIds: string[]): Promise<Map<string, { version: number; json_schema: unknown }>> {
    const map = new Map<string, { version: number; json_schema: unknown }>();
    if (categoryIds.length === 0) return map;
    const rows = await this.pool.query<{ category_id: string; version: number; json_schema: unknown }>(
      `SELECT DISTINCT ON (category_id) category_id, version, json_schema
       FROM mod_gear_catalog.category_spec_schema
       WHERE category_id = ANY($1::uuid[]) AND review_status = 'published'
       ORDER BY category_id, version DESC`,
      [categoryIds],
    );
    for (const row of rows.rows) map.set(row.category_id, row);
    return map;
  }

  private async requireCategory(client: Pool | PoolClient, categoryId: string): Promise<CategoryRow> {
    if (!z.uuid().safeParse(categoryId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await client.query<CategoryRow>(
      `SELECT id, sport_id, code, name_zh, name_en, family, sort_order FROM mod_gear_catalog.category WHERE id = $1`,
      [categoryId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'GEAR_CATEGORY_UNKNOWN');
    return row;
  }

  private async requireBrand(client: Pool | PoolClient, brandId: string): Promise<void> {
    const rows = await client.query(`SELECT 1 FROM mod_gear_catalog.brand WHERE id = $1`, [brandId]);
    if (!rows.rows[0]) throw new ApiException(404, 'NOT_FOUND');
  }

  private async requireSport(sportId: string, client?: Pool | PoolClient): Promise<void> {
    const db = client ?? this.pool;
    const rows = await db.query(`SELECT 1 FROM core_sports.sports WHERE id = $1`, [sportId]);
    if (!rows.rows[0]) throw new ApiException(404, 'SPORT_NOT_FOUND');
  }

  private async limitWrite(actorId: string): Promise<void> {
    await this.limits.hit(`gear-catalog:write:${actorId}`, WRITE_LIMIT, WINDOW_MS, 'RATE_LIMITED');
  }
}

function toCatalogRef(row: CatalogRefRow): GearCatalogProductRef {
  return {
    productId: row.id,
    sportId: row.sport_id,
    categoryCode: row.category_code,
    family: row.family,
    slug: row.slug,
    published: row.status === 'published',
  };
}

function parseLimit(value: string | undefined): number {
  if (value === undefined || value === '') return 20;
  if (!/^\d+$/.test(value)) throw new ApiException(400, 'VALIDATION_FAILED');
  const limit = Number(value);
  if (limit < 1 || limit > 50) throw new ApiException(400, 'VALIDATION_FAILED');
  return limit;
}

function emptyToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

function encodeCursor(publishedAt: string, id: string): string {
  return Buffer.from(`${publishedAt}\n${id}`).toString('base64url');
}

function decodeCursor(cursor: string): { publishedAt: string; id: string } | null {
  try {
    const text = Buffer.from(cursor, 'base64url').toString('utf8');
    const [publishedAt, id] = text.split('\n');
    if (!publishedAt || !id || Number.isNaN(Date.parse(publishedAt)) || !z.uuid().safeParse(id).success) return null;
    return { publishedAt, id };
  } catch {
    return null;
  }
}

function variantIssues(schema: unknown, variants: VariantInput[]): boolean {
  if (!isRecord(schema) || !isRecord(schema.properties)) return false;
  const handed = schema.properties.handedness;
  const size = schema.properties.sizeLabel ?? schema.properties.size;
  return variants.some((variant) => {
    if (handed && schemaErrors(handed, variant.handedness ?? 'na').length > 0) return true;
    if (size && variant.sizeLabel != null && schemaErrors(size, variant.sizeLabel).length > 0) return true;
    return false;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pgCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') return error.code;
  return null;
}
