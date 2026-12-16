import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { z } from 'zod';
import { decodeCursor, encodeCursor } from '../../core/commerce/commerce.policy';
import { CommerceService } from '../../core/commerce/commerce.service';
import { PG_POOL } from '../../core/config/tokens';
import { withTransaction } from '../../core/kernel/db/tx';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { ageYears } from '../../core/profiles/age';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import type { CourierProvider } from '../../ports/courier';
import { NotImplementedError } from '../../ports/not-implemented.error';
import { COURIER_PROVIDER, FIELD_ENCRYPTION } from '../../ports/tokens';
import { eraseFields, openAddresses, sealAddress, type AddressBody } from './shop.addresses';
import { LIVE_LISTING, loadSettings, pageLimit } from './shop.catalog.service';
import type {
  AddressInput,
  AddressView,
  cartViewSchema,
  CheckoutInput,
  CheckoutPreviewInput,
  previewSchema,
  ReturnView,
  ShopOrderView,
} from './shop.dto';
import {
  ADULT_AGE,
  ITEM_LINE,
  MAX_ADDRESSES,
  MAX_CART_LINES,
  SHIPPING_LINE,
  shippingFee,
} from './shop.policy';
import { moveStock } from './shop.stock';
import { asBuyer, asService, priorResponse, requestHash, requireKey, requireUuid } from './shop.tx';
import { itemsOf, presentShopOrder, returnViews, withOrderFacts, type ShopOrderRow } from './shop.views';

type CartView = z.infer<typeof cartViewSchema>;
type Preview = z.infer<typeof previewSchema>;

interface CartLine {
  listingId: string;
  quantity: number;
  nameZh: string | null;
  nameEn: string | null;
  sizeLabel: string | null;
  unitPriceFen: number;
  variantId: string;
  productId: string;
  live: boolean;
}

interface Plan {
  lines: CartLine[];
  goodsFen: number;
  shippingFeeFen: number;
  locationId: string;
  address: AddressBody | null;
}

@Injectable()
export class ShopBuyerService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CommerceService) private readonly commerce: CommerceService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(FIELD_ENCRYPTION) private readonly encryption: FieldEncryptionPort,
    @Inject(COURIER_PROVIDER) private readonly courier: CourierProvider,
  ) {}

  async addresses(userId: string): Promise<{ items: AddressView[] }> {
    const rows = await this.addressRows(userId);
    const opened = await openAddresses(this.pool, this.encryption, rows.map((row) => row.encrypted_field_id));
    return {
      items: rows.flatMap((row) => {
        const body = opened.get(row.encrypted_field_id);
        return body ? [{ id: row.id, isDefault: row.is_default, ...body }] : [];
      }),
    };
  }

  /** Creates, or with `addressId` replaces, one address. The first one is the default. */
  async saveAddress(userId: string, input: AddressInput, addressId?: string): Promise<AddressView> {
    if (addressId) requireUuid(addressId, 'ADDRESS_NOT_FOUND');
    const { isDefault, ...body } = input;
    const id = addressId ?? randomUUID();
    const stored = await asBuyer(this.pool, userId, async (client) => {
      // One writer per account at a time: the limit and the single default both need it.
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`shop.address:${userId}`]);
      const existing = await client.query<{ id: string; encrypted_field_id: string; is_default: boolean }>(
        `SELECT id, encrypted_field_id, is_default FROM mod_shop.address`,
      );
      const current = existing.rows.find((row) => row.id === addressId);
      if (addressId && !current) throw new ApiException(404, 'ADDRESS_NOT_FOUND');
      if (!addressId && existing.rows.length >= MAX_ADDRESSES) throw new ApiException(409, 'ADDRESS_LIMIT');
      const makeDefault = isDefault === true || current?.is_default === true || existing.rows.length === 0;
      await asService(client);
      const fieldId = await sealAddress(client, this.encryption, { type: 'shop_address', id }, body);
      if (current) await eraseFields(client, [current.encrypted_field_id]);
      if (makeDefault) await client.query(`UPDATE mod_shop.address SET is_default = false WHERE user_id = $1`, [userId]);
      await client.query(
        `INSERT INTO mod_shop.address (id, user_id, encrypted_field_id, is_default) VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET encrypted_field_id = $3, is_default = $4, updated_at = now()`,
        [id, userId, fieldId, makeDefault],
      );
      return makeDefault;
    });
    return { id, isDefault: stored, ...body };
  }

  async removeAddress(userId: string, addressId: string): Promise<void> {
    requireUuid(addressId, 'ADDRESS_NOT_FOUND');
    await asBuyer(this.pool, userId, async (client) => {
      const removed = await client.query<{ encrypted_field_id: string }>(
        `DELETE FROM mod_shop.address WHERE id = $1 RETURNING encrypted_field_id`,
        [addressId],
      );
      if (!removed.rows[0]) throw new ApiException(404, 'ADDRESS_NOT_FOUND');
      await asService(client);
      await eraseFields(client, [removed.rows[0].encrypted_field_id]);
    });
  }

  async cart(userId: string): Promise<CartView> {
    const lines = await this.cartLines(this.pool, userId);
    return {
      items: lines.map((line) => ({
        listingId: line.listingId,
        quantity: line.quantity,
        nameZh: line.nameZh ?? '',
        nameEn: line.nameEn ?? '',
        sizeLabel: line.sizeLabel,
        unitPriceFen: line.unitPriceFen,
        available: line.live,
      })),
      goodsFen: lines.filter((line) => line.live).reduce((sum, line) => sum + line.unitPriceFen * line.quantity, 0),
    };
  }

  async setCartItem(userId: string, listingId: string, quantity: number): Promise<CartView> {
    requireUuid(listingId, 'LISTING_NOT_FOUND');
    const live = await this.pool.query(`SELECT 1 FROM ${LIVE_LISTING} WHERE l.status = 'published' AND l.id = $1`, [listingId]);
    if (live.rowCount !== 1) throw new ApiException(404, 'LISTING_NOT_FOUND');
    await asBuyer(this.pool, userId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`shop.cart:${userId}`]);
      const others = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM mod_shop.cart_item WHERE listing_id <> $1`, [
        listingId,
      ]);
      if ((others.rows[0]?.n ?? 0) >= MAX_CART_LINES) throw new ApiException(409, 'CART_LIMIT');
      await client.query(
        `INSERT INTO mod_shop.cart_item (user_id, listing_id, quantity) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, listing_id) DO UPDATE SET quantity = $3`,
        [userId, listingId, quantity],
      );
    });
    return this.cart(userId);
  }

  /** Without a listing id the whole cart is emptied. */
  async removeCartItem(userId: string, listingId?: string): Promise<CartView> {
    if (listingId) requireUuid(listingId, 'LISTING_NOT_FOUND');
    await asBuyer(this.pool, userId, async (client) => {
      await client.query(`DELETE FROM mod_shop.cart_item WHERE $1::uuid IS NULL OR listing_id = $1`, [listingId ?? null]);
    });
    return this.cart(userId);
  }

  async preview(userId: string, input: CheckoutPreviewInput): Promise<Preview> {
    const plan = await this.plan(userId, input);
    return { goodsFen: plan.goodsFen, shippingFeeFen: plan.shippingFeeFen, payableFen: plan.goodsFen + plan.shippingFeeFen };
  }

  /**
   * The commerce order, the fulfilment row, the reservation and the emptied cart commit in one transaction, so there
   * is never an order without its stock or stock held without an order.
   */
  async checkout(
    userId: string,
    header: string | undefined,
    input: CheckoutInput,
  ): Promise<{ replayed: boolean; order: ShopOrderView }> {
    const key = requireKey(header);
    const scope = `checkout:${userId}`;
    const hash = requestHash(input);
    const prior = await priorResponse<{ shopOrderId: string }>(this.pool, scope, key, hash);
    if (prior) return { replayed: true, order: await this.order(userId, prior.shopOrderId) };
    await this.limits.hit(`order:create:${userId}`, 20, 60 * 60 * 1000, 'RATE_LIMITED');
    await this.assertAdult(userId);
    const shopOrderId = randomUUID();
    let replayed = false;
    try {
      const plan = await this.plan(userId, input);
      if (input.expectedTotalFen !== plan.goodsFen + plan.shippingFeeFen) throw new ApiException(409, 'PRICE_CHANGED');
      const lines = plan.lines.map((line) => ({ type: ITEM_LINE, refId: line.listingId, quantity: line.quantity }));
      if (plan.shippingFeeFen > 0) {
        const quoteId = randomUUID();
        await this.pool.query(`INSERT INTO mod_shop.checkout_quote (id, user_id, shipping_fee_fen) VALUES ($1, $2, $3)`, [
          quoteId,
          userId,
          plan.shippingFeeFen,
        ]);
        lines.push({ type: SHIPPING_LINE, refId: quoteId, quantity: 1 });
      }
      const created = await this.commerce.createAttributedOrder({
        buyerUserId: userId,
        idempotencyScope: `shop:${userId}`,
        idempotencyKey: key,
        body: { lines },
        metadata: { source: 'shop' },
        withinTransaction: async (client, orderId) => {
          await this.fulfil(client, { userId, orderId, shopOrderId, method: input.method, plan });
          await client.query(`INSERT INTO mod_shop.idempotency (scope, key, request_hash, response) VALUES ($1, $2, $3, $4::jsonb)`, [
            scope,
            key,
            hash,
            JSON.stringify({ shopOrderId }),
          ]);
        },
      });
      replayed = created.replayed;
    } catch (error) {
      // A concurrent twin of this request may have taken the cart first.
      const twin = await priorResponse<{ shopOrderId: string }>(this.pool, scope, key, hash);
      if (!twin) throw error;
      replayed = true;
    }
    const stored = await priorResponse<{ shopOrderId: string }>(this.pool, scope, key, hash);
    if (!stored) throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
    return { replayed, order: await this.order(userId, stored.shopOrderId) };
  }

  async order(userId: string, shopOrderId: string): Promise<ShopOrderView> {
    requireUuid(shopOrderId, 'SHOP_ORDER_NOT_FOUND');
    const found = await asBuyer(this.pool, userId, async (client) => {
      const rows = await client.query<ShopOrderRow>(`SELECT * FROM mod_shop.shop_order WHERE id = $1`, [shopOrderId]);
      return { rows: rows.rows, items: await itemsOf(client, [shopOrderId]) };
    });
    const [row] = await withOrderFacts(this.pool, found.rows);
    if (!row) throw new ApiException(404, 'SHOP_ORDER_NOT_FOUND');
    return presentShopOrder(row, found.items.get(row.id) ?? []);
  }

  async orders(userId: string, query: { cursor?: string; limit?: string }): Promise<{ items: ShopOrderView[]; nextCursor: string | null }> {
    const limit = pageLimit(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');
    const found = await asBuyer(this.pool, userId, async (client) => {
      const rows = await client.query<ShopOrderRow>(
        `SELECT * FROM mod_shop.shop_order
         WHERE $1::timestamptz IS NULL OR (date_trunc('milliseconds', created_at), id) < ($1::timestamptz, $2::uuid)
         ORDER BY date_trunc('milliseconds', created_at) DESC, id DESC LIMIT $3`,
        [cursor?.at ?? null, cursor?.id ?? null, limit + 1],
      );
      const page = rows.rows.slice(0, limit);
      return { page, more: rows.rows.length > limit, items: await itemsOf(client, page.map((row) => row.id)) };
    });
    const rows = await withOrderFacts(this.pool, found.page);
    const last = rows.at(-1);
    return {
      items: rows.map((row) => presentShopOrder(row, found.items.get(row.id) ?? [])),
      nextCursor: found.more && last ? encodeCursor(new Date(last.created_at), last.id) : null,
    };
  }

  returns(userId: string): Promise<{ items: ReturnView[] }> {
    return asBuyer(this.pool, userId, async (client) => ({
      items: await returnViews(client, 'ORDER BY created_at DESC, id LIMIT 100', []),
    }));
  }

  /** Everything the shop holds about this account, addresses in clear. */
  async exportForUser(userId: string): Promise<Record<string, unknown>> {
    const orderRows = await this.pool.query<ShopOrderRow>(
      `SELECT * FROM mod_shop.shop_order WHERE user_id = $1 ORDER BY created_at`,
      [userId],
    );
    const rows = await withOrderFacts(this.pool, orderRows.rows);
    const items = await itemsOf(this.pool, rows.map((row) => row.id));
    const addressed = rows.flatMap((row) => (row.address_field_id ? [row.address_field_id] : []));
    const shipTo = await openAddresses(this.pool, this.encryption, addressed);
    return {
      addresses: (await this.addresses(userId)).items,
      cart: (await this.cart(userId)).items,
      orders: rows.map((row) => ({
        ...presentShopOrder(row, items.get(row.id) ?? []),
        address: row.address_field_id ? (shipTo.get(row.address_field_id) ?? null) : null,
      })),
      returns: await returnViews(this.pool, 'WHERE user_id = $1 ORDER BY created_at', [userId]),
    };
  }

  /** Under 18 by any profile the account holds for itself: the same rule as event signup. */
  async assertAdult(userId: string): Promise<void> {
    const rows = await this.pool.query<{ dob: string }>(
      `SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS dob FROM core_profiles.members WHERE account_id = $1`,
      [userId],
    );
    if (rows.rows.some((row) => ageYears(row.dob) < ADULT_AGE)) throw new ApiException(403, 'MINOR_CANNOT_ORDER');
  }

  private async addressRows(userId: string): Promise<{ id: string; encrypted_field_id: string; is_default: boolean }[]> {
    return asBuyer(this.pool, userId, async (client) => {
      const rows = await client.query<{ id: string; encrypted_field_id: string; is_default: boolean }>(
        `SELECT id, encrypted_field_id, is_default FROM mod_shop.address ORDER BY is_default DESC, created_at, id`,
      );
      return rows.rows;
    });
  }

  /** Read on the service role so an unpublished item still shows in the cart, marked unavailable. */
  private async cartLines(db: Pool | PoolClient, userId: string): Promise<CartLine[]> {
    const rows = await db.query<CartLine>(
      `SELECT ci.listing_id AS "listingId", ci.quantity, p.name_zh AS "nameZh", p.name_en AS "nameEn",
              v.size_label AS "sizeLabel", l.price_fen AS "unitPriceFen", l.variant_id AS "variantId",
              l.product_id AS "productId",
              (l.status = 'published' AND p.status = 'published' AND v.status = 'active') AS live
       FROM mod_shop.cart_item AS ci
       JOIN mod_shop.listing AS l ON l.id = ci.listing_id
       JOIN mod_gear_catalog.product AS p ON p.id = l.product_id
       JOIN mod_gear_catalog.product_variant AS v ON v.id = l.variant_id
       WHERE ci.user_id = $1 ORDER BY ci.added_at, ci.listing_id`,
      [userId],
    );
    return rows.rows;
  }

  private async plan(userId: string, input: CheckoutPreviewInput): Promise<Plan> {
    const lines = await this.cartLines(this.pool, userId);
    if (lines.length === 0) throw new ApiException(409, 'CART_EMPTY');
    if (lines.some((line) => !line.live)) throw new ApiException(409, 'LISTING_UNAVAILABLE');
    let address: AddressBody | null = null;
    if (input.method === 'shipping') {
      if (this.courier.available === false) throw new NotImplementedError('Courier');
      const row = (await this.addressRows(userId)).find((item) => item.id === input.addressId);
      if (!row) throw new ApiException(404, 'ADDRESS_NOT_FOUND');
      const opened = await openAddresses(this.pool, this.encryption, [row.encrypted_field_id]);
      address = opened.get(row.encrypted_field_id) ?? null;
      if (!address) throw new ApiException(404, 'ADDRESS_NOT_FOUND');
    }
    const goodsFen = lines.reduce((sum, line) => sum + line.unitPriceFen * line.quantity, 0);
    return {
      lines,
      goodsFen,
      shippingFeeFen: shippingFee(input.method, goodsFen, await loadSettings(this.pool)),
      locationId: await this.chooseLocation(input, lines),
      address,
    };
  }

  /** One location serves the whole order: the chosen pickup point, or the first warehouse that has everything. */
  private async chooseLocation(input: CheckoutPreviewInput, lines: CartLine[]): Promise<string> {
    const candidates = await this.pool.query<{ id: string }>(
      `SELECT id FROM mod_shop.location
       WHERE active AND owner_tenant_id IS NULL AND kind = $1 AND ($2::uuid IS NULL OR id = $2) ORDER BY priority, id`,
      [input.method === 'shipping' ? 'warehouse' : 'pickup', input.method === 'pickup' ? input.pickupLocationId : null],
    );
    if (candidates.rows.length === 0) throw new ApiException(404, 'STOCK_LOCATION_NOT_FOUND');
    for (const { id } of candidates.rows) {
      const short = await this.pool.query(
        `SELECT 1 FROM unnest($2::uuid[], $3::int[]) AS want (variant_id, quantity)
         LEFT JOIN mod_shop.stock_level AS s ON s.location_id = $1 AND s.variant_id = want.variant_id
         WHERE COALESCE(s.on_hand - s.reserved, 0) < want.quantity LIMIT 1`,
        [id, lines.map((line) => line.variantId), lines.map((line) => line.quantity)],
      );
      if (short.rowCount === 0) return id;
    }
    throw new ApiException(409, 'OUT_OF_STOCK');
  }

  /** Runs inside the commerce order transaction, after its lines are written. */
  private async fulfil(
    client: PoolClient,
    input: { userId: string; orderId: string; shopOrderId: string; method: 'shipping' | 'pickup'; plan: Plan },
  ): Promise<void> {
    const { userId, orderId, shopOrderId, method, plan } = input;
    const ordered = await client.query<{
      line_type: string;
      ref_id: string;
      title: string;
      subtitle: string;
      quantity: number;
      unit_price_fen: number;
      line_total_fen: number;
    }>(
      `SELECT line_type, ref_id, title, subtitle, quantity, unit_price_fen, line_total_fen
       FROM core_commerce.order_line WHERE order_id = $1`,
      [orderId],
    );
    // Taking the cart is the claim: of two checkouts of one cart, the second finds the rows gone and rolls back.
    const taken = await client.query<{ listing_id: string; quantity: number }>(
      `DELETE FROM mod_shop.cart_item WHERE user_id = $1 AND listing_id = ANY($2::uuid[]) RETURNING listing_id, quantity`,
      [userId, plan.lines.map((line) => line.listingId)],
    );
    const inCart = new Map(taken.rows.map((row) => [row.listing_id, row.quantity]));
    if (plan.lines.some((line) => inCart.get(line.listingId) !== line.quantity)) throw new ApiException(409, 'VERSION_CONFLICT');
    const items = ordered.rows.filter((line) => line.line_type === ITEM_LINE);
    const goodsFen = items.reduce((sum, line) => sum + line.line_total_fen, 0);
    const feeFen = ordered.rows.filter((line) => line.line_type === SHIPPING_LINE).reduce((sum, line) => sum + line.line_total_fen, 0);
    // A price or the shipping setting moved between planning and pricing.
    if (goodsFen !== plan.goodsFen || feeFen !== plan.shippingFeeFen || feeFen !== shippingFee(method, goodsFen, await loadSettings(client))) {
      throw new ApiException(409, 'PRICE_CHANGED');
    }
    const addressFieldId = plan.address
      ? await sealAddress(client, this.encryption, { type: 'shop_order', id: shopOrderId }, plan.address)
      : null;
    await client.query(
      `INSERT INTO mod_shop.shop_order
        (id, user_id, order_id, kind, method, status, location_id, address_field_id, goods_fen, shipping_fee_fen)
       VALUES ($1, $2, $3, 'sale', $4, 'awaiting_payment', $5, $6, $7, $8)`,
      [shopOrderId, userId, orderId, method, plan.locationId, addressFieldId, goodsFen, feeFen],
    );
    // Variant order, the same for every transaction, so two carts holding the same goods cannot deadlock.
    for (const line of [...plan.lines].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
      const priced = items.find((item) => item.ref_id === line.listingId);
      if (!priced) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
      const itemId = randomUUID();
      await client.query(
        `INSERT INTO mod_shop.shop_order_item
          (id, user_id, shop_order_id, listing_id, variant_id, product_id, title, subtitle, quantity, unit_price_fen,
           line_ref, stock_state)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'reserved')`,
        [
          itemId,
          userId,
          shopOrderId,
          line.listingId,
          line.variantId,
          line.productId,
          priced.title,
          priced.subtitle,
          priced.quantity,
          priced.unit_price_fen,
          priced.ref_id,
        ],
      );
      await moveStock(client, {
        locationId: plan.locationId,
        variantId: line.variantId,
        kind: 'reserve',
        onHand: 0,
        reserved: line.quantity,
        refType: 'shop_order_item',
        refId: itemId,
        actorId: userId,
      });
    }
  }

  /** Removes the address book and cart at once, and the order addresses whose fulfilment is over. */
  async forgetAccount(client: PoolClient, userId: string): Promise<void> {
    const book = await client.query<{ encrypted_field_id: string }>(
      `DELETE FROM mod_shop.address WHERE user_id = $1 RETURNING encrypted_field_id`,
      [userId],
    );
    await eraseFields(client, book.rows.map((row) => row.encrypted_field_id));
    await client.query(`DELETE FROM mod_shop.cart_item WHERE user_id = $1`, [userId]);
    await client.query(`DELETE FROM mod_shop.checkout_quote WHERE user_id = $1`, [userId]);
    await this.scrubDeletedAccounts(client);
  }

  /** An order still on its way keeps its address until it arrives or is called off. */
  async scrubDeletedAccounts(db: Pool | PoolClient): Promise<number> {
    const stale = await db.query<{ id: string; address_field_id: string }>(
      `SELECT so.id, so.address_field_id FROM mod_shop.shop_order AS so
       JOIN core_identity.users AS u ON u.id = so.user_id AND u.anonymized_at IS NOT NULL
       WHERE so.address_field_id IS NOT NULL AND so.status IN ('shipped', 'delivered', 'collected', 'cancelled')`,
    );
    if (stale.rows.length === 0) return 0;
    await db.query(`UPDATE mod_shop.shop_order SET address_field_id = NULL WHERE id = ANY($1::uuid[])`, [
      stale.rows.map((row) => row.id),
    ]);
    await eraseFields(db, stale.rows.map((row) => row.address_field_id));
    return stale.rows.length;
  }

  async purgeQuotes(): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      await client.query(`DELETE FROM mod_shop.checkout_quote WHERE created_at < now() - interval '1 day'`);
    });
  }
}
