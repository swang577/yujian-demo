import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { z } from 'zod';
import { decodeCursor } from '../../core/commerce/commerce.policy';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withTransaction } from '../../core/kernel/db/tx';
import { ApiException } from '../../core/kernel/http/api.exception';
import type {
  adminListingSchema,
  listingDetailSchema,
  listingViewSchema,
  LocationInput,
  locationViewSchema,
  stockViewSchema,
} from './shop.dto';
import { moveStock } from './shop.stock';
import { asPublic, idempotent, requireUuid } from './shop.tx';

export type ListingView = z.infer<typeof listingViewSchema>;
type ListingDetail = z.infer<typeof listingDetailSchema>;
type AdminListing = z.infer<typeof adminListingSchema>;
type LocationView = z.infer<typeof locationViewSchema>;
type StockView = z.infer<typeof stockViewSchema>;

export interface Settings {
  shippingFeeFen: number;
  freeShippingThresholdFen: number;
}

export async function loadSettings(db: Pool | PoolClient): Promise<Settings> {
  const rows = await db.query<Settings>(
    `SELECT shipping_fee_fen AS "shippingFeeFen", free_shipping_threshold_fen AS "freeShippingThresholdFen" FROM mod_shop.settings`,
  );
  const row = rows.rows[0];
  if (!row) throw new ApiException(500, 'INTERNAL_ERROR');
  return row;
}

/** A listing is sold only while it is published and the catalog still shows the product and variant. */
export const LIVE_LISTING = `mod_shop.listing AS l
  JOIN mod_gear_catalog.product AS p ON p.id = l.product_id AND p.status = 'published'
  JOIN mod_gear_catalog.product_variant AS v ON v.id = l.variant_id AND v.status = 'active'
  JOIN mod_gear_catalog.brand AS b ON b.id = p.brand_id
  JOIN mod_gear_catalog.category AS c ON c.id = p.category_id`;

const LISTING_COLUMNS = `l.id, l.product_id AS "productId", l.variant_id AS "variantId", p.sport_id AS "sportId",
  c.code AS "categoryCode", b.name_zh AS "brandNameZh", b.name_en AS "brandNameEn", p.name_zh AS "nameZh",
  p.name_en AS "nameEn", p.summary_zh AS "summaryZh", p.summary_en AS "summaryEn", v.sku, v.size_label AS "sizeLabel",
  v.handedness::text AS handedness, l.price_fen AS "priceFen", v.msrp_fen AS "msrpFen",
  EXISTS (SELECT 1 FROM mod_shop.stock_level AS s JOIN mod_shop.location AS loc ON loc.id = s.location_id AND loc.active
          WHERE s.variant_id = l.variant_id AND s.on_hand > s.reserved) AS "inStock",
  COALESCE((SELECT array_agg(m.asset_id ORDER BY m.sort_order, m.asset_id) FROM mod_gear_catalog.product_media AS m
            WHERE m.product_id = p.id), '{}') AS "mediaAssetIds"`;

const LOCATION_COLUMNS = `id, kind, name, tenant_location_id AS "tenantLocationId", province, city, district,
  address_line AS "addressLine"`;

const ADMIN_LISTING_COLUMNS = `id, variant_id AS "variantId", product_id AS "productId", price_fen AS "priceFen", status`;

@Injectable()
export class ShopCatalogService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
  ) {}

  async browse(query: {
    q?: string;
    sportId?: string;
    categoryCode?: string;
    productId?: string;
    cursor?: string;
    limit?: string;
  }): Promise<{ items: ListingView[]; nextCursor: string | null }> {
    if (query.q !== undefined && (typeof query.q !== 'string' || query.q.length > 80)) throw new ApiException(400, 'VALIDATION_FAILED');
    const limit = pageLimit(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');
    const productId = query.productId ? requireUuid(query.productId) : null;
    return asPublic(this.pool, async (client) => {
      const rows = await client.query<ListingView & { at: string }>(
        `SELECT ${LISTING_COLUMNS}, to_char(l.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at
         FROM ${LIVE_LISTING}
         WHERE l.status = 'published'
           AND ($1::text IS NULL OR p.sport_id = $1)
           AND ($2::text IS NULL OR c.code = $2)
           AND ($3::uuid IS NULL OR p.id = $3)
           AND ($4::timestamptz IS NULL OR (l.created_at, l.id) < ($4::timestamptz, $5::uuid))
           AND ($7::text IS NULL OR strpos(lower(concat_ws(' ', p.name_zh, p.name_en, b.name_zh, b.name_en, v.sku, c.name_zh, c.name_en)), lower($7)) > 0)
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT $6`,
        [query.sportId || null, query.categoryCode || null, productId, cursor?.at ?? null, cursor?.id ?? null, limit + 1, query.q?.trim() || null],
      );
      const page = rows.rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map(({ at: _at, ...item }) => item),
        // The cursor keeps the stored microseconds, so rows created in the same millisecond are not skipped.
        nextCursor: rows.rows.length > limit && last ? Buffer.from(`${last.at}|${last.id}`).toString('base64url') : null,
      };
    });
  }

  async listing(listingId: string): Promise<ListingDetail> {
    requireUuid(listingId, 'LISTING_NOT_FOUND');
    return asPublic(this.pool, async (client) => {
      const found = await client.query<ListingView>(
        `SELECT ${LISTING_COLUMNS} FROM ${LIVE_LISTING} WHERE l.status = 'published' AND l.id = $1`,
        [listingId],
      );
      const listing = found.rows[0];
      if (!listing) throw new ApiException(404, 'LISTING_NOT_FOUND');
      const pickup = await client.query<{ id: string }>(
        `SELECT loc.id FROM mod_shop.stock_level AS s
         JOIN mod_shop.location AS loc ON loc.id = s.location_id AND loc.active AND loc.kind = 'pickup'
         WHERE s.variant_id = $1 AND s.on_hand > s.reserved ORDER BY loc.priority, loc.id`,
        [listing.variantId],
      );
      return { ...listing, pickupLocationIds: pickup.rows.map((row) => row.id) };
    });
  }

  async pickupPoints(): Promise<{ items: LocationView[] }> {
    return asPublic(this.pool, async (client) => {
      const rows = await client.query<LocationView>(
        `SELECT ${LOCATION_COLUMNS} FROM mod_shop.location WHERE active AND kind = 'pickup' ORDER BY priority, name, id`,
      );
      return { items: rows.rows };
    });
  }

  shippingPolicy(): Promise<Settings> {
    return asPublic(this.pool, (client) => loadSettings(client));
  }

  async updateSettings(adminId: string, input: Settings): Promise<Settings> {
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE mod_shop.settings SET shipping_fee_fen = $1, free_shipping_threshold_fen = $2, updated_by = $3, updated_at = now()`,
        [input.shippingFeeFen, input.freeShippingThresholdFen, adminId],
      );
      await this.record(client, adminId, 'admin.shop_settings_updated', 'shop_settings', 'shipping', { ...input });
    });
    return loadSettings(this.pool);
  }

  async createLocation(adminId: string, input: LocationInput): Promise<LocationView> {
    const id = randomUUID();
    let address: { province: string; city: string; district: string; addressLine: string };
    if (input.kind === 'pickup') {
      if (!input.tenantLocationId) throw new ApiException(400, 'VALIDATION_FAILED');
      const found = await this.pool.query<typeof address>(
        `SELECT COALESCE(l.province_code, '') AS province, COALESCE(l.city_code, '') AS city,
                COALESCE(l.district_code, '') AS district, l.address_line AS "addressLine"
         FROM core_tenancy.location AS l JOIN core_tenancy.merchant AS m ON m.id = l.tenant_id AND m.status = 'verified'
         WHERE l.id = $1`,
        [input.tenantLocationId],
      );
      if (!found.rows[0]) throw new ApiException(404, 'STOCK_LOCATION_NOT_FOUND');
      address = found.rows[0];
    } else {
      const { province, city, district, addressLine } = input;
      if (input.tenantLocationId || !province || !city || !district || !addressLine) throw new ApiException(400, 'VALIDATION_FAILED');
      address = { province, city, district, addressLine };
    }
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO mod_shop.location
          (id, kind, name, tenant_location_id, contact_name, contact_phone, province, city, district, address_line, priority)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          id,
          input.kind,
          input.name,
          input.tenantLocationId ?? null,
          input.contactName,
          input.contactPhone,
          address.province,
          address.city,
          address.district,
          address.addressLine,
          input.priority ?? 100,
        ],
      );
      await this.record(client, adminId, 'admin.shop_location_created', 'shop_location', id, { kind: input.kind });
    });
    return this.location(id);
  }

  async updateLocation(
    adminId: string,
    locationId: string,
    patch: { name?: string; contactName?: string; contactPhone?: string; priority?: number; active?: boolean },
  ): Promise<LocationView> {
    requireUuid(locationId, 'STOCK_LOCATION_NOT_FOUND');
    await withTransaction(this.pool, async (client) => {
      const updated = await client.query(
        `UPDATE mod_shop.location
         SET name = COALESCE($2, name), contact_name = COALESCE($3, contact_name), contact_phone = COALESCE($4, contact_phone),
             priority = COALESCE($5, priority), active = COALESCE($6, active)
         WHERE id = $1`,
        [locationId, patch.name ?? null, patch.contactName ?? null, patch.contactPhone ?? null, patch.priority ?? null, patch.active ?? null],
      );
      if (updated.rowCount !== 1) throw new ApiException(404, 'STOCK_LOCATION_NOT_FOUND');
      await this.record(client, adminId, 'admin.shop_location_updated', 'shop_location', locationId, {
        fields: Object.keys(patch),
      });
    });
    return this.location(locationId);
  }

  async locations(): Promise<{ items: (LocationView & { active: boolean })[] }> {
    const rows = await this.pool.query<LocationView & { active: boolean }>(
      `SELECT ${LOCATION_COLUMNS}, active FROM mod_shop.location ORDER BY priority, name, id`,
    );
    return { items: rows.rows };
  }

  async adminListings(query: { status?: string; limit?: string; offset?: string }): Promise<{ items: AdminListing[] }> {
    const rows = await this.pool.query<AdminListing>(
      `SELECT ${ADMIN_LISTING_COLUMNS} FROM mod_shop.listing WHERE ($1::text IS NULL OR status = $1)
       ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
      [query.status || null, pageLimit(query.limit), pageOffset(query.offset)],
    );
    return { items: rows.rows };
  }

  async createListing(adminId: string, input: { variantId: string; priceFen: number }): Promise<AdminListing> {
    const id = randomUUID();
    await withTransaction(this.pool, async (client) => {
      const variant = await client.query<{ product_id: string }>(
        `SELECT product_id FROM mod_gear_catalog.product_variant WHERE id = $1`,
        [input.variantId],
      );
      const productId = variant.rows[0]?.product_id;
      if (!productId) throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
      const inserted = await client.query(
        `INSERT INTO mod_shop.listing (id, variant_id, product_id, price_fen) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [id, input.variantId, productId, input.priceFen],
      );
      if (inserted.rowCount !== 1) throw new ApiException(409, 'LISTING_EXISTS');
      await this.record(client, adminId, 'admin.shop_listing_created', 'shop_listing', id, { priceFen: input.priceFen });
    });
    return this.adminListing(id);
  }

  async priceListing(adminId: string, listingId: string, priceFen: number): Promise<AdminListing> {
    requireUuid(listingId, 'LISTING_NOT_FOUND');
    await withTransaction(this.pool, async (client) => {
      const updated = await client.query(`UPDATE mod_shop.listing SET price_fen = $2, updated_at = now() WHERE id = $1`, [
        listingId,
        priceFen,
      ]);
      if (updated.rowCount !== 1) throw new ApiException(404, 'LISTING_NOT_FOUND');
      await this.record(client, adminId, 'admin.shop_listing_priced', 'shop_listing', listingId, { priceFen });
    });
    return this.adminListing(listingId);
  }

  async publish(adminId: string, listingId: string, publish: boolean): Promise<AdminListing> {
    requireUuid(listingId, 'LISTING_NOT_FOUND');
    await withTransaction(this.pool, async (client) => {
      if (publish) {
        const exists = await client.query(`SELECT 1 FROM mod_shop.listing WHERE id = $1`, [listingId]);
        if (exists.rowCount !== 1) throw new ApiException(404, 'LISTING_NOT_FOUND');
        const live = await client.query(`SELECT 1 FROM ${LIVE_LISTING} WHERE l.id = $1`, [listingId]);
        if (live.rowCount !== 1) throw new ApiException(409, 'LISTING_UNAVAILABLE');
      }
      const updated = await client.query(`UPDATE mod_shop.listing SET status = $2, updated_at = now() WHERE id = $1`, [
        listingId,
        publish ? 'published' : 'unpublished',
      ]);
      if (updated.rowCount !== 1) throw new ApiException(404, 'LISTING_NOT_FOUND');
      const action = publish ? 'admin.shop_listing_published' : 'admin.shop_listing_unpublished';
      await this.record(client, adminId, action, 'shop_listing', listingId, {});
    });
    return this.adminListing(listingId);
  }

  receive(
    adminId: string,
    key: string | undefined,
    input: { locationId: string; variantId: string; quantity: number; note?: string },
  ): Promise<StockView> {
    return this.stockWrite(adminId, key, 'receipt', input, async (client) => {
      await this.assertStockRef(client, input.locationId, input.variantId);
      await moveStock(client, {
        locationId: input.locationId,
        variantId: input.variantId,
        kind: 'receipt',
        onHand: input.quantity,
        reserved: 0,
        actorId: adminId,
        note: input.note,
      });
      return this.stockOf(client, input.locationId, input.variantId);
    });
  }

  adjust(
    adminId: string,
    key: string | undefined,
    input: { locationId: string; variantId: string; delta: number; note: string },
  ): Promise<StockView> {
    return this.stockWrite(adminId, key, 'adjustment', input, async (client) => {
      await this.assertStockRef(client, input.locationId, input.variantId);
      await moveStock(client, {
        locationId: input.locationId,
        variantId: input.variantId,
        kind: 'adjustment',
        onHand: input.delta,
        reserved: 0,
        actorId: adminId,
        note: input.note,
      });
      return this.stockOf(client, input.locationId, input.variantId);
    });
  }

  transfer(
    adminId: string,
    key: string | undefined,
    input: { variantId: string; fromLocationId: string; toLocationId: string; quantity: number; note?: string },
  ): Promise<{ from: StockView; to: StockView }> {
    if (input.fromLocationId === input.toLocationId) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.stockWrite(adminId, key, 'transfer', input, async (client) => {
      const transferId = randomUUID();
      // Both ends in id order, so two opposite transfers cannot deadlock.
      for (const locationId of [input.fromLocationId, input.toLocationId].sort()) {
        await this.assertStockRef(client, locationId, input.variantId);
        const out = locationId === input.fromLocationId;
        await moveStock(client, {
          locationId,
          variantId: input.variantId,
          kind: out ? 'transfer_out' : 'transfer_in',
          onHand: out ? -input.quantity : input.quantity,
          reserved: 0,
          refType: 'transfer',
          refId: transferId,
          actorId: adminId,
          note: input.note,
        });
      }
      return {
        from: await this.stockOf(client, input.fromLocationId, input.variantId),
        to: await this.stockOf(client, input.toLocationId, input.variantId),
      };
    });
  }

  async stock(query: { locationId?: string; variantId?: string; limit?: string; offset?: string }): Promise<{ items: StockView[] }> {
    const rows = await this.pool.query<StockView>(
      `SELECT location_id AS "locationId", variant_id AS "variantId", on_hand AS "onHand", reserved FROM mod_shop.stock_level
       WHERE ($1::uuid IS NULL OR location_id = $1) AND ($2::uuid IS NULL OR variant_id = $2)
       ORDER BY location_id, variant_id LIMIT $3 OFFSET $4`,
      [optionalUuid(query.locationId), optionalUuid(query.variantId), pageLimit(query.limit), pageOffset(query.offset)],
    );
    return { items: rows.rows };
  }

  async movements(query: {
    locationId?: string;
    variantId?: string;
    cursor?: string;
    limit?: string;
  }): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
    const limit = pageLimit(query.limit);
    if (query.cursor && !/^\d{1,18}$/.test(query.cursor)) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await this.pool.query<{ id: string }>(
      `SELECT id, location_id AS "locationId", variant_id AS "variantId", kind, on_hand_delta AS "onHandDelta",
              reserved_delta AS "reservedDelta", ref_type AS "refType", ref_id AS "refId", actor_id AS "actorId", note,
              created_at AS "createdAt"
       FROM mod_shop.stock_movement
       WHERE ($1::uuid IS NULL OR location_id = $1) AND ($2::uuid IS NULL OR variant_id = $2) AND ($3::bigint IS NULL OR id < $3)
       ORDER BY id DESC LIMIT $4`,
      [optionalUuid(query.locationId), optionalUuid(query.variantId), query.cursor ?? null, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    return { items: page, nextCursor: rows.rows.length > limit ? (page.at(-1)?.id ?? null) : null };
  }

  private stockWrite<T>(
    adminId: string,
    key: string | undefined,
    operation: string,
    input: unknown,
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    return idempotent(this.pool, `stock:${adminId}`, key, { operation, input }, async (client) => {
      const result = await work(client);
      await this.record(client, adminId, `admin.shop_stock_${operation}`, 'shop_stock', (input as { variantId: string }).variantId, {
        ...(input as Record<string, unknown>),
      });
      return result;
    });
  }

  private async assertStockRef(client: PoolClient, locationId: string, variantId: string): Promise<void> {
    const location = await client.query(`SELECT 1 FROM mod_shop.location WHERE id = $1`, [locationId]);
    if (location.rowCount !== 1) throw new ApiException(404, 'STOCK_LOCATION_NOT_FOUND');
    const variant = await client.query(`SELECT 1 FROM mod_gear_catalog.product_variant WHERE id = $1`, [variantId]);
    if (variant.rowCount !== 1) throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
  }

  private async stockOf(client: PoolClient, locationId: string, variantId: string): Promise<StockView> {
    const rows = await client.query<StockView>(
      `SELECT location_id AS "locationId", variant_id AS "variantId", on_hand AS "onHand", reserved FROM mod_shop.stock_level
       WHERE location_id = $1 AND variant_id = $2`,
      [locationId, variantId],
    );
    return rows.rows[0] as StockView;
  }

  private async location(id: string): Promise<LocationView> {
    const rows = await this.pool.query<LocationView>(`SELECT ${LOCATION_COLUMNS} FROM mod_shop.location WHERE id = $1`, [id]);
    return rows.rows[0] as LocationView;
  }

  private async adminListing(id: string): Promise<AdminListing> {
    const rows = await this.pool.query<AdminListing>(`SELECT ${ADMIN_LISTING_COLUMNS} FROM mod_shop.listing WHERE id = $1`, [id]);
    return rows.rows[0] as AdminListing;
  }

  private async record(
    client: PoolClient,
    adminId: string,
    action: string,
    targetType: string,
    targetId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.append({ actorType: 'admin', actorId: adminId, action, targetType, targetId, metadata, client });
  }
}

export function pageLimit(value: string | undefined): number {
  if (value === undefined || value === '') return 20;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ApiException(400, 'VALIDATION_FAILED');
  return limit;
}

function pageOffset(value: string | undefined): number {
  if (value === undefined || value === '') return 0;
  const offset = Number(value);
  if (!Number.isInteger(offset) || offset < 0 || offset > 100_000) throw new ApiException(400, 'VALIDATION_FAILED');
  return offset;
}

function optionalUuid(value: string | undefined): string | null {
  return value ? requireUuid(value) : null;
}
