import { randomInt, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { z } from 'zod';
import { encodeCursor, decodeCursor } from '../../core/commerce/commerce.policy';
import { isOnItsWay } from '../../core/commerce/commerce.refund-state';
import { CommerceService } from '../../core/commerce/commerce.service';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ApiException } from '../../core/kernel/http/api.exception';
import { safeEqualText } from '../../core/kernel/security/hash';
import type { CourierProvider } from '../../ports/courier';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import { COURIER_PROVIDER, FIELD_ENCRYPTION } from '../../ports/tokens';
import { openAddresses, sealAddress } from './shop.addresses';
import { LIVE_LISTING, pageLimit } from './shop.catalog.service';
import type { adminShopOrderSchema, InspectInput, ReturnInput, ReturnView, ShopOrderView } from './shop.dto';
import {
  AUTO_DELIVER_DAYS,
  cancellable,
  FULFILMENT_STATUSES,
  ITEM_LINE,
  RETURN_STATUSES,
  returnable,
  returnDeadline,
  SHIPPING_LINE,
} from './shop.policy';
import { type ItemRow, lockItems, moveStock, settleStock } from './shop.stock';
import { idempotent, requireUuid } from './shop.tx';
import {
  effectiveStatus,
  itemsOf,
  type OrderedRow,
  presentShopOrder,
  returnViews,
  type ShopOrderRow,
  withOrderFacts,
} from './shop.views';

export type AdminShopOrder = z.infer<typeof adminShopOrderSchema>;

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

interface RefundSlice {
  type: string;
  refId: string;
  amountFen: number;
}

interface ReturnRow {
  id: string;
  user_id: string;
  shop_order_id: string;
  order_id: string;
  kind: 'return' | 'exchange';
  status: (typeof RETURN_STATUSES)[number];
  shipping_refund_fen?: number;
}

interface ReturnItemRow {
  item_id: string;
  quantity: number;
  exchange_listing_id: string | null;
}

/** Everything that happens to an order after checkout: picking to collection, calling it off, sending it back. */
@Injectable()
export class ShopFulfilmentService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CommerceService) private readonly commerce: CommerceService,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(FIELD_ENCRYPTION) private readonly encryption: FieldEncryptionPort,
    @Inject(COURIER_PROVIDER) private readonly courier: CourierProvider,
  ) {}

  async adminOrders(query: { status?: string; cursor?: string; limit?: string }): Promise<{ items: AdminShopOrder[]; nextCursor: string | null }> {
    const limit = pageLimit(query.limit);
    const status = query.status || null;
    if (status && !(FULFILMENT_STATUSES as readonly string[]).includes(status)) throw new ApiException(400, 'VALIDATION_FAILED');
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');
    const found = await this.pool.query<ShopOrderRow>(
      `SELECT so.* FROM mod_shop.shop_order AS so JOIN core_commerce."order" AS o ON o.id = so.order_id
       WHERE ($1::text IS NULL OR CASE
                WHEN so.status <> 'awaiting_payment' THEN so.status
                WHEN o.status = 'pending_payment' THEN 'awaiting_payment'
                WHEN o.status = 'cancelled' THEN 'cancelled'
                ELSE 'paid' END = $1)
         AND ($2::timestamptz IS NULL OR (date_trunc('milliseconds', so.created_at), so.id) < ($2::timestamptz, $3::uuid))
       ORDER BY date_trunc('milliseconds', so.created_at) DESC, so.id DESC LIMIT $4`,
      [status, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
    );
    const rows = await withOrderFacts(this.pool, found.rows.slice(0, limit));
    const items = await itemsOf(this.pool, rows.map((row) => row.id));
    const last = rows.at(-1);
    return {
      items: rows.map((row) => this.forStaff(row, items.get(row.id) ?? [])),
      nextCursor: found.rows.length > limit && last ? encodeCursor(new Date(last.created_at), last.id) : null,
    };
  }

  /** The one read that opens the address, so it leaves a trace. */
  async adminOrder(adminId: string, shopOrderId: string): Promise<AdminShopOrder> {
    const view = await this.staffView(shopOrderId);
    const row = await this.pool.query<{ address_field_id: string | null }>(
      `SELECT address_field_id FROM mod_shop.shop_order WHERE id = $1`,
      [shopOrderId],
    );
    const fieldId = row.rows[0]?.address_field_id;
    if (!fieldId) return view;
    const address = (await openAddresses(this.pool, this.encryption, [fieldId])).get(fieldId) ?? null;
    await this.audit.append({
      actorType: 'admin',
      actorId: adminId,
      action: 'admin.shop_address_viewed',
      targetType: 'shop_order',
      targetId: shopOrderId,
      metadata: {},
    });
    return { ...view, address };
  }

  async pick(adminId: string, shopOrderId: string): Promise<AdminShopOrder> {
    await this.transition(adminId, shopOrderId, 'admin.shop_order_picking', async (client, order) => {
      if (order.status === 'picking') return false;
      if (order.status !== 'paid') throw invalidState();
      await client.query(`UPDATE mod_shop.shop_order SET status = 'picking', updated_at = now() WHERE id = $1`, [order.id]);
      return true;
    });
    return this.staffView(shopOrderId);
  }

  async ship(adminId: string, shopOrderId: string): Promise<AdminShopOrder> {
    await this.transition(adminId, shopOrderId, 'admin.shop_order_shipped', async (client, order) => {
      if (order.status === 'shipped') return false;
      if (order.method !== 'shipping' || order.status !== 'picking' || !order.address_field_id) throw invalidState();
      const recipient = (await openAddresses(client, this.encryption, [order.address_field_id])).get(order.address_field_id);
      const location = await client.query<{
        contact_name: string;
        contact_phone: string;
        province: string;
        city: string;
        district: string;
        address_line: string;
      }>(`SELECT * FROM mod_shop.location WHERE id = $1`, [order.location_id]);
      const sender = location.rows[0];
      if (!recipient || !sender) throw invalidState();
      const items = await lockItems(client, order.id);
      // Keyed by the shop order: if this transaction fails after the courier accepted, the retry is the same parcel.
      const shipment = await this.courier.createShipment({
        shipmentNo: order.id,
        sender: {
          name: sender.contact_name,
          phone: sender.contact_phone,
          province: sender.province,
          city: sender.city,
          district: sender.district,
          detail: sender.address_line,
        },
        recipient: {
          name: recipient.recipientName,
          phone: recipient.phone,
          province: recipient.province,
          city: recipient.city,
          district: recipient.district,
          detail: recipient.detail,
        },
        parcels: items.reduce((sum, item) => sum + item.quantity, 0),
      });
      await settleStock(client, order, 'fulfilled', adminId);
      await client.query(
        `UPDATE mod_shop.shop_order SET status = 'shipped', carrier = $2, tracking_no = $3, shipped_at = now(), updated_at = now()
         WHERE id = $1`,
        [order.id, shipment.carrier, shipment.trackingNo],
      );
      await this.publish(client, 'shop.order_shipped', order, { carrier: shipment.carrier, trackingNo: shipment.trackingNo });
      return true;
    });
    return this.staffView(shopOrderId);
  }

  async ready(adminId: string, shopOrderId: string): Promise<AdminShopOrder> {
    await this.transition(adminId, shopOrderId, 'admin.shop_order_ready', async (client, order) => {
      if (order.status === 'ready_for_pickup') return false;
      if (order.method !== 'pickup' || order.status !== 'picking') throw invalidState();
      const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
      await client.query(
        `UPDATE mod_shop.shop_order SET status = 'ready_for_pickup', pickup_code = $2, ready_at = now(), updated_at = now() WHERE id = $1`,
        [order.id, code],
      );
      await this.publish(client, 'shop.order_ready_for_pickup', order);
      return true;
    });
    return this.staffView(shopOrderId);
  }

  async collect(adminId: string, shopOrderId: string, pickupCode: string): Promise<AdminShopOrder> {
    await this.transition(adminId, shopOrderId, 'admin.shop_order_collected', async (client, order) => {
      if (order.status !== 'ready_for_pickup') throw invalidState();
      if (!order.pickup_code || !safeEqualText(order.pickup_code, pickupCode.trim().toUpperCase())) {
        throw new ApiException(422, 'PICKUP_CODE_INVALID');
      }
      await settleStock(client, order, 'fulfilled', adminId);
      await this.complete(client, order, 'collected');
      return true;
    });
    await this.closeCommerceOrder(shopOrderId);
    return this.staffView(shopOrderId);
  }

  async deliver(adminId: string, shopOrderId: string): Promise<AdminShopOrder> {
    await this.markDelivered(shopOrderId, { type: 'admin', id: adminId });
    return this.staffView(shopOrderId);
  }

  async confirmReceipt(userId: string, shopOrderId: string): Promise<void> {
    await this.markDelivered(shopOrderId, { type: 'user', id: userId });
  }

  /** A parcel nobody confirms still starts its return window. */
  async autoDeliver(now = new Date()): Promise<number> {
    const due = await this.pool.query<{ id: string }>(
      `SELECT id FROM mod_shop.shop_order WHERE status = 'shipped' AND shipped_at <= $1`,
      [new Date(now.getTime() - AUTO_DELIVER_DAYS * 24 * 60 * 60 * 1000)],
    );
    for (const row of due.rows) await this.markDelivered(row.id, { type: 'system', id: 'shop' });
    return due.rows.length;
  }

  /**
   * Calls off an order nothing has left the shelf for. The stock goes back first and the order rests in `cancelling`
   * until every line has been refunded to itself; asking again finishes a refund that failed.
   */
  async cancel(actor: { type: 'user' | 'admin'; id: string }, shopOrderId: string): Promise<void> {
    requireUuid(shopOrderId, 'SHOP_ORDER_NOT_FOUND');
    const plan = await withTransaction(this.pool, async (client) => {
      const order = await this.lockOrder(client, shopOrderId, actor.type === 'user' ? actor.id : null);
      if (order.status === 'cancelled') return null;
      if (order.status === 'awaiting_payment') return { unpaid: true as const, order };
      if (order.status === 'cancelling') return { unpaid: false as const, order, slices: order.cancel_refunds ?? [] };
      if (!cancellable(order.status)) throw new ApiException(409, 'ORDER_NOT_CANCELLABLE');
      const slices = await this.cancelSlices(client, order);
      await settleStock(client, order, 'released', actor.id);
      await client.query(
        `UPDATE mod_shop.shop_order SET status = 'cancelling', pickup_code = NULL, cancel_refunds = $2::jsonb, updated_at = now()
         WHERE id = $1`,
        [order.id, JSON.stringify(slices)],
      );
      await this.audit.append({
        actorType: actor.type,
        actorId: actor.id,
        action: 'shop.order_cancel_requested',
        targetType: 'shop_order',
        targetId: order.id,
        metadata: {},
        client,
      });
      return { unpaid: false as const, order, slices };
    });
    if (!plan) return;
    if (plan.unpaid) {
      await this.commerce.cancelOrder(plan.order.user_id, plan.order.order_id);
      await this.pool.query(
        `UPDATE mod_shop.shop_order SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = 'awaiting_payment'`,
        [plan.order.id],
      );
      return;
    }
    for (const slice of plan.slices) {
      await this.refundLine(actor.id, plan.order.order_id, slice, `shop:cancel:${plan.order.id}:${slice.refId}`, 'shop_cancel');
    }
    await withTransaction(this.pool, async (client) => {
      const done = await client.query(
        `UPDATE mod_shop.shop_order SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = 'cancelling'`,
        [plan.order.id],
      );
      if (done.rowCount === 1) await this.publish(client, 'shop.order_cancelled', plan.order);
    });
  }

  /**
   * Finishes cancels and returns whose money did not all go out. While commerce still holds a refund of the order it is
   * left to retry it; after that this sends the lines that were never reserved and closes the case.
   */
  async resumeRefunds(): Promise<void> {
    const idle = `NOT EXISTS (SELECT 1 FROM core_commerce.refund AS f WHERE f.order_id = x.order_id AND f.status = 'pending' AND f.created_by <> 'system')`;
    const cancels = await this.pool.query<{ id: string }>(
      `SELECT id FROM mod_shop.shop_order AS x WHERE status = 'cancelling' AND ${idle} ORDER BY updated_at LIMIT 100`,
    );
    const returns = await this.pool.query<ReturnRow>(
      `SELECT * FROM mod_shop.return_request AS x WHERE status = 'refunding' AND ${idle} ORDER BY decided_at LIMIT 100`,
    );
    const work = [
      ...cancels.rows.map((row) => () => this.cancel({ type: 'admin', id: 'commerce-retry' }, row.id)),
      ...returns.rows.map((row) => () => this.refundReturn('commerce-retry', row)),
    ];
    for (const run of work) {
      // One stuck order must not hold up the rest; the next run tries it again.
      await run().catch(() => process.stderr.write('shop refund not resumed\n'));
    }
  }

  /** The unpaid order died (buyer cancel or timeout). Nothing was paid, so there is nobody to tell about a refund. */
  async closeUnpaid(client: PoolClient, orderId: string): Promise<void> {
    const found = await client.query<{ id: string; location_id: string }>(
      `SELECT id, location_id FROM mod_shop.shop_order WHERE order_id = $1 AND status = 'awaiting_payment' FOR UPDATE`,
      [orderId],
    );
    for (const order of found.rows) {
      await settleStock(client, order, 'released');
      await client.query(`UPDATE mod_shop.shop_order SET status = 'cancelled', updated_at = now() WHERE id = $1`, [order.id]);
    }
  }

  /** The commerce order was refunded in full elsewhere: whatever has not left yet stays. */
  async stopForRefund(client: PoolClient, orderId: string): Promise<void> {
    const open = await client.query<{ id: string }>(
      // A capture that arrived too late is refunded by commerce itself; `closeUnpaid` has already dealt with those.
      `SELECT id FROM mod_shop.shop_order
       WHERE order_id = $1 AND status IN ('awaiting_payment', 'paid', 'picking', 'ready_for_pickup') ORDER BY id`,
      [orderId],
    );
    for (const { id } of open.rows) {
      const order = await this.lockOrder(client, id, null);
      if (!cancellable(order.status)) continue;
      await settleStock(client, order, 'released');
      await client.query(`UPDATE mod_shop.shop_order SET status = 'cancelled', pickup_code = NULL, updated_at = now() WHERE id = $1`, [
        id,
      ]);
      await this.publish(client, 'shop.order_cancelled', order);
    }
  }

  async requestReturn(userId: string, shopOrderId: string, header: string | undefined, input: ReturnInput): Promise<ReturnView> {
    requireUuid(shopOrderId, 'SHOP_ORDER_NOT_FOUND');
    const created = await idempotent(this.pool, `return:${userId}`, header, { shopOrderId, input }, async (client) => {
      const order = await this.lockOrder(client, shopOrderId, userId);
      if (!returnable(order.status)) throw invalidState();
      if (order.completed_at && Date.now() > returnDeadline(new Date(order.completed_at)).getTime()) {
        throw new ApiException(409, 'RETURN_WINDOW_CLOSED');
      }
      const items = await lockItems(client, order.id);
      const used = await client.query<{ item_id: string; quantity: number }>(
        `SELECT ri.item_id, sum(ri.quantity)::int AS quantity
         FROM mod_shop.return_item AS ri JOIN mod_shop.return_request AS r ON r.id = ri.return_id
         WHERE r.shop_order_id = $1 AND r.status NOT IN ('rejected', 'cancelled') GROUP BY ri.item_id`,
        [order.id],
      );
      const returnId = randomUUID();
      await client.query(
        `INSERT INTO mod_shop.return_request (id, user_id, shop_order_id, order_id, kind, status, reason)
         VALUES ($1, $2, $3, $4, $5, 'requested', $6)`,
        [returnId, userId, order.id, order.order_id, input.kind, input.reason ?? ''],
      );
      for (const wanted of input.items) {
        const item = items.find((candidate) => candidate.id === wanted.itemId);
        if (!item) throw new ApiException(404, 'SHOP_ORDER_NOT_FOUND');
        const taken = used.rows.find((row) => row.item_id === item.id)?.quantity ?? 0;
        if (wanted.quantity > item.quantity - taken) throw new ApiException(409, 'RETURN_QUANTITY_EXCEEDED');
        if ((input.kind === 'exchange') !== Boolean(wanted.exchangeListingId)) throw new ApiException(400, 'VALIDATION_FAILED');
        if (wanted.exchangeListingId) await this.exchangeTarget(client, item, wanted.exchangeListingId);
        await client.query(
          `INSERT INTO mod_shop.return_item (return_id, user_id, item_id, quantity, exchange_listing_id) VALUES ($1, $2, $3, $4, $5)`,
          [returnId, userId, item.id, wanted.quantity, wanted.exchangeListingId ?? null],
        );
      }
      await this.publishReturn(client, 'shop.return_requested', {
        id: returnId,
        user_id: userId,
        shop_order_id: order.id,
        order_id: order.order_id,
        kind: input.kind,
        status: 'requested',
      });
      return { returnId };
    });
    return this.returnView(created.returnId);
  }

  async cancelReturn(userId: string, returnId: string): Promise<ReturnView> {
    requireUuid(returnId, 'RETURN_NOT_FOUND');
    await withTransaction(this.pool, async (client) => {
      const request = await this.lockReturn(client, returnId);
      if (request.user_id !== userId) throw new ApiException(404, 'RETURN_NOT_FOUND');
      if (request.status === 'cancelled') return;
      if (request.status !== 'requested') throw invalidState();
      await client.query(`UPDATE mod_shop.return_request SET status = 'cancelled', decided_at = now() WHERE id = $1`, [returnId]);
    });
    return this.returnView(returnId);
  }

  async adminReturns(query: { status?: string; limit?: string }): Promise<{ items: ReturnView[] }> {
    const status = query.status || null;
    if (status && !(RETURN_STATUSES as readonly string[]).includes(status)) throw new ApiException(400, 'VALIDATION_FAILED');
    return {
      items: await returnViews(this.pool, 'WHERE $1::text IS NULL OR status = $1 ORDER BY created_at, id LIMIT $2', [
        status,
        pageLimit(query.limit),
      ]),
    };
  }

  async receiveReturn(adminId: string, returnId: string): Promise<ReturnView> {
    requireUuid(returnId, 'RETURN_NOT_FOUND');
    await withTransaction(this.pool, async (client) => {
      const request = await this.lockReturn(client, returnId);
      if (request.status === 'received') return;
      if (request.status !== 'requested') throw invalidState();
      await client.query(`UPDATE mod_shop.return_request SET status = 'received', received_at = now() WHERE id = $1`, [returnId]);
      await this.record(client, adminId, 'admin.shop_return_received', 'shop_return', returnId);
    });
    return this.returnView(returnId);
  }

  /**
   * The decision on received goods. Restocking and the decision commit first; the money follows line by line. A
   * return left in `refunding` is finished by inspecting it again, which restocks nothing a second time.
   */
  async inspect(adminId: string, returnId: string, input: InspectInput): Promise<ReturnView> {
    requireUuid(returnId, 'RETURN_NOT_FOUND');
    const outcome = await withTransaction(this.pool, async (client) => {
      const request = await this.lockReturn(client, returnId);
      if (request.status === 'refunding') {
        // The decision is made and money may already be out: it can only be finished.
        if (input.outcome === 'reject') throw invalidState();
        return request;
      }
      if (request.status !== 'received') throw invalidState();
      const order = await this.lockOrder(client, request.shop_order_id, null);
      const lines = (
        await client.query<ReturnItemRow>(
          `SELECT item_id, quantity, exchange_listing_id FROM mod_shop.return_item WHERE return_id = $1 ORDER BY item_id`,
          [returnId],
        )
      ).rows;
      if (input.outcome === 'reject') {
        if (!input.rejectReason) throw new ApiException(400, 'VALIDATION_FAILED');
        await client.query(
          `UPDATE mod_shop.return_request SET status = 'rejected', reject_reason = $2, decided_at = now() WHERE id = $1`,
          [returnId, input.rejectReason],
        );
        await this.record(client, adminId, 'admin.shop_return_rejected', 'shop_return', returnId);
        await this.publishReturn(client, 'shop.return_rejected', request);
        return null;
      }
      const items = await lockItems(client, order.id);
      const returned = lines.map((line) => ({ ...line, item: items.find((item) => item.id === line.item_id) as ItemRow }));
      // Every stock row this decision can touch, locked in one order: two opposite exchanges would deadlock otherwise.
      await client.query(
        `SELECT 1 FROM mod_shop.stock_level WHERE location_id = $1 AND variant_id IN (
           SELECT variant_id FROM mod_shop.shop_order_item WHERE id = ANY($2::uuid[])
           UNION SELECT variant_id FROM mod_shop.listing WHERE id = ANY($3::uuid[]))
         ORDER BY variant_id FOR UPDATE`,
        [order.location_id, lines.map((line) => line.item_id), lines.flatMap((line) => line.exchange_listing_id ?? [])],
      );
      if (input.restock !== false) {
        for (const line of [...returned].sort((a, b) => a.item.variant_id.localeCompare(b.item.variant_id))) {
          await moveStock(client, {
            locationId: order.location_id,
            variantId: line.item.variant_id,
            kind: 'return_restock',
            onHand: line.quantity,
            reserved: 0,
            refType: 'shop_return',
            refId: returnId,
            actorId: adminId,
          });
        }
      }
      await this.record(client, adminId, 'admin.shop_return_accepted', 'shop_return', returnId);
      const platformFault = input.platformFault === true;
      await client.query(`UPDATE mod_shop.return_request SET platform_fault = $2 WHERE id = $1`, [returnId, platformFault]);
      if (request.kind === 'exchange' && input.outcome === 'accept') {
        const replacementId = await this.openReplacement(client, order, returned, adminId);
        await client.query(
          `UPDATE mod_shop.return_request SET status = 'exchanged', replacement_order_id = $2, decided_at = now() WHERE id = $1`,
          [returnId, replacementId],
        );
        await this.publishReturn(client, 'shop.exchange_approved', request);
        return null;
      }
      const shippingFen = platformFault ? await this.shippingToRefund(client, request.order_id) : 0;
      await client.query(
        `UPDATE mod_shop.return_request SET status = 'refunding', kind = 'return', shipping_refund_fen = $2, decided_at = now()
         WHERE id = $1`,
        [returnId, shippingFen],
      );
      return { ...request, kind: 'return' as const, shipping_refund_fen: shippingFen };
    });
    if (outcome) await this.refundReturn(adminId, outcome);
    return this.returnView(returnId);
  }

  private async refundReturn(adminId: string, request: ReturnRow): Promise<void> {
    const amounts = await this.pool.query<RefundSlice>(
      `SELECT $2::text AS type, i.line_ref AS "refId", sum(i.unit_price_fen * r.quantity)::int AS "amountFen"
       FROM mod_shop.return_item AS r JOIN mod_shop.shop_order_item AS i ON i.id = r.item_id
       WHERE r.return_id = $1 GROUP BY i.line_ref ORDER BY i.line_ref`,
      [request.id, ITEM_LINE],
    );
    if (request.shipping_refund_fen) {
      const fee = await this.pool.query<{ ref_id: string }>(
        `SELECT ref_id FROM core_commerce.order_line WHERE order_id = $1 AND line_type = $2`,
        [request.order_id, SHIPPING_LINE],
      );
      for (const line of fee.rows) {
        amounts.rows.push({ type: SHIPPING_LINE, refId: line.ref_id, amountFen: request.shipping_refund_fen });
      }
    }
    let onItsWay = false;
    for (const slice of amounts.rows) {
      const waiting = await this.refundLine(adminId, request.order_id, slice, `shop:return:${request.id}:${slice.refId}`, 'shop_return');
      onItsWay ||= waiting;
    }
    // "Refunded" is only said once it is true; the follow-up closes the return when the money has gone.
    if (onItsWay) return;
    await withTransaction(this.pool, async (client) => {
      const done = await client.query(`UPDATE mod_shop.return_request SET status = 'refunded' WHERE id = $1 AND status = 'refunding'`, [
        request.id,
      ]);
      if (done.rowCount === 1) await this.publishReturn(client, 'shop.return_refunded', request);
    });
  }

  /** What is left of the outbound fee once refunds already made or promised are taken off. It goes back once. */
  private async shippingToRefund(client: PoolClient, orderId: string): Promise<number> {
    // Returns of a sale and of its replacement lock different rows: the sale row serialises them.
    await client.query(`SELECT 1 FROM mod_shop.shop_order WHERE order_id = $1 AND kind = 'sale' FOR UPDATE`, [orderId]);
    const found = await client.query<{ fen: number }>(
      `SELECT GREATEST(0, LEAST(l.amount_fen - l.refunded_fen, l.amount_fen - (
                SELECT COALESCE(sum(r.shipping_refund_fen), 0) FROM mod_shop.return_request AS r WHERE r.order_id = $1)))::int AS fen
       FROM core_commerce.order_line AS l WHERE l.order_id = $1 AND l.line_type = $2`,
      [orderId, SHIPPING_LINE],
    );
    return found.rows[0]?.fen ?? 0;
  }

  /** The existing refund path, held to one line so a neighbour's money is never touched. */
  private async refundLine(actorId: string, orderId: string, slice: RefundSlice, requestKey: string, reasonCode: string): Promise<boolean> {
    const send = (amountFen: number, key: string) =>
      isOnItsWay(
        this.commerce.refund(
          actorId,
          orderId,
          { amountFen, reasonCode, reasonText: reasonCode === 'shop_cancel' ? 'Cancelled before shipment' : 'Return accepted' },
          { requestKey: key, line: { type: slice.type, refId: slice.refId } },
        ),
      );
    // An earlier attempt already settled on sending less: finish that one, at the amount it reserved.
    const started = await this.pool.query<{ amount_fen: number }>(`SELECT amount_fen FROM core_commerce.refund WHERE request_key = $1`, [
      `${requestKey}:rest`,
    ]);
    if (started.rows[0]) {
      return send(started.rows[0].amount_fen, `${requestKey}:rest`);
    }
    try {
      return await send(slice.amountFen, requestKey);
    } catch (error) {
      const refusedAsSpent =
        error instanceof ApiException && ['REFUND_AMOUNT_EXCEEDS_REMAINING', 'ORDER_NOT_REFUNDABLE'].includes(error.code);
      if (!refusedAsSpent) throw error;
      // A line's `refunded_fen` also counts money reserved by a refund still waiting to be sent. Only when nothing is
      // waiting can it be read as "somebody has already given this back by hand".
      const line = await this.pool.query<{ left: number; waiting: boolean }>(
        `SELECT COALESCE(sum(amount_fen - refunded_fen), 0)::int AS left,
                -- A refund of a capture that came too late reserves nothing on any line.
                EXISTS (SELECT 1 FROM core_commerce.refund
                        WHERE order_id = $1 AND status = 'pending' AND created_by <> 'system') AS waiting
         FROM core_commerce.order_line WHERE order_id = $1 AND line_type = $2 AND ref_id = $3`,
        [orderId, slice.type, slice.refId],
      );
      const found = line.rows[0];
      if (!found || found.waiting) throw error;
      const remaining = Math.min(found.left, slice.amountFen);
      if (remaining === slice.amountFen) throw error;
      return remaining > 0 ? send(remaining, `${requestKey}:rest`) : false;
    }
  }

  /** A sale gives back every line in full; a replacement gives back what its items cost on the original lines. */
  private async cancelSlices(client: PoolClient, order: ShopOrderRow): Promise<RefundSlice[]> {
    const rows =
      order.kind === 'sale'
        ? await client.query<RefundSlice>(
            `SELECT line_type AS type, ref_id AS "refId", (amount_fen - refunded_fen) AS "amountFen"
             FROM core_commerce.order_line WHERE order_id = $1 AND amount_fen > refunded_fen ORDER BY line_type, ref_id`,
            [order.order_id],
          )
        : await client.query<RefundSlice>(
            `SELECT $2::text AS type, line_ref AS "refId", sum(unit_price_fen * quantity)::int AS "amountFen"
             FROM mod_shop.shop_order_item WHERE shop_order_id = $1 GROUP BY line_ref ORDER BY line_ref`,
            [order.id, ITEM_LINE],
          );
    return rows.rows;
  }

  private async exchangeTarget(
    client: PoolClient,
    item: ItemRow,
    listingId: string,
  ): Promise<{ variant_id: string; product_id: string; title: string; subtitle: string }> {
    const found = await client.query<{ variant_id: string; product_id: string; title: string; subtitle: string; price_fen: number }>(
      `SELECT l.variant_id, l.product_id, p.name_zh AS title, concat_ws(' ', b.name_zh, v.size_label) AS subtitle, l.price_fen
       FROM ${LIVE_LISTING} WHERE l.status = 'published' AND l.id = $1`,
      [listingId],
    );
    const target = found.rows[0];
    if (!target || target.product_id !== item.product_id) throw new ApiException(422, 'EXCHANGE_NOT_ALLOWED');
    const current = await client.query<{ price_fen: number }>(`SELECT price_fen FROM mod_shop.listing WHERE id = $1`, [item.listing_id]);
    if (target.price_fen !== item.unit_price_fen && target.price_fen !== current.rows[0]?.price_fen) {
      throw new ApiException(422, 'EXCHANGE_NOT_ALLOWED');
    }
    return target;
  }

  private async openReplacement(
    client: PoolClient,
    order: OrderedRow,
    returned: (ReturnItemRow & { item: ItemRow })[],
    adminId: string,
  ): Promise<string> {
    const id = randomUUID();
    let addressFieldId: string | null = null;
    if (order.method === 'shipping') {
      const address = order.address_field_id
        ? (await openAddresses(client, this.encryption, [order.address_field_id])).get(order.address_field_id)
        : undefined;
      if (!address) throw invalidState();
      addressFieldId = await sealAddress(client, this.encryption, { type: 'shop_order', id }, address);
    }
    const targets = [];
    for (const line of returned) {
      targets.push({ line, target: await this.exchangeTarget(client, line.item, line.exchange_listing_id ?? '') });
    }
    const goodsFen = targets.reduce((sum, { line }) => sum + line.item.unit_price_fen * line.quantity, 0);
    await client.query(
      `INSERT INTO mod_shop.shop_order
        (id, user_id, order_id, kind, method, status, location_id, address_field_id, goods_fen, shipping_fee_fen)
       VALUES ($1, $2, $3, 'exchange', $4, 'paid', $5, $6, $7, 0)`,
      [id, order.user_id, order.order_id, order.method, order.location_id, addressFieldId, goodsFen],
    );
    for (const { line, target } of targets.sort((a, b) => a.target.variant_id.localeCompare(b.target.variant_id))) {
      const itemId = randomUUID();
      await client.query(
        `INSERT INTO mod_shop.shop_order_item
          (id, user_id, shop_order_id, listing_id, variant_id, product_id, title, subtitle, quantity, unit_price_fen,
           line_ref, stock_state)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'reserved')`,
        [
          itemId,
          order.user_id,
          id,
          line.exchange_listing_id,
          target.variant_id,
          target.product_id,
          target.title,
          target.subtitle,
          line.quantity,
          line.item.unit_price_fen,
          line.item.line_ref,
        ],
      );
      await moveStock(client, {
        locationId: order.location_id,
        variantId: target.variant_id,
        kind: 'reserve',
        onHand: 0,
        reserved: line.quantity,
        refType: 'shop_order_item',
        refId: itemId,
        actorId: adminId,
      });
    }
    return id;
  }

  private async markDelivered(shopOrderId: string, actor: { type: 'user' | 'admin' | 'system'; id: string }): Promise<void> {
    requireUuid(shopOrderId, 'SHOP_ORDER_NOT_FOUND');
    await withTransaction(this.pool, async (client) => {
      const order = await this.lockOrder(client, shopOrderId, actor.type === 'user' ? actor.id : null);
      if (order.status === 'delivered') return;
      if (order.status !== 'shipped') throw invalidState();
      await this.complete(client, order, 'delivered');
      await this.audit.append({
        actorType: actor.type,
        actorId: actor.id,
        action: 'shop.order_delivered',
        targetType: 'shop_order',
        targetId: order.id,
        metadata: {},
        client,
      });
    });
    await this.closeCommerceOrder(shopOrderId);
  }

  private async complete(client: PoolClient, order: ShopOrderRow, status: 'delivered' | 'collected'): Promise<void> {
    await client.query(
      `UPDATE mod_shop.shop_order SET status = $2, pickup_code = NULL, completed_at = now(), updated_at = now() WHERE id = $1`,
      [order.id, status],
    );
    await this.publish(client, 'shop.order_completed', order);
  }

  /** `paid` becomes `fulfilled` once nothing on the commerce order is still waiting to reach the buyer. */
  private async closeCommerceOrder(shopOrderId: string): Promise<void> {
    const done = await this.pool.query<{ order_id: string }>(
      `SELECT so.order_id FROM mod_shop.shop_order AS so WHERE so.id = $1 AND NOT EXISTS (
         SELECT 1 FROM mod_shop.shop_order AS other WHERE other.order_id = so.order_id
           AND other.status NOT IN ('delivered', 'collected', 'cancelled'))`,
      [shopOrderId],
    );
    if (done.rows[0]) await this.commerce.markOrderFulfilled(done.rows[0].order_id);
  }

  private async transition(
    adminId: string,
    shopOrderId: string,
    action: string,
    work: (client: PoolClient, order: OrderedRow) => Promise<boolean>,
  ): Promise<void> {
    requireUuid(shopOrderId, 'SHOP_ORDER_NOT_FOUND');
    await withTransaction(this.pool, async (client) => {
      const order = await this.lockOrder(client, shopOrderId, null);
      // Fully refunded elsewhere and not yet heard of here: nothing may leave the shelf.
      if (order.order_status === 'refunded' && cancellable(order.status)) throw invalidState();
      if (await work(client, order)) await this.record(client, adminId, action, 'shop_order', order.id);
    });
  }

  /** Locks one fulfilment and first brings it up to date with what commerce knows about payment. */
  private async lockOrder(client: PoolClient, shopOrderId: string, userId: string | null): Promise<OrderedRow> {
    const locked = await client.query<ShopOrderRow>(`SELECT * FROM mod_shop.shop_order WHERE id = $1 FOR UPDATE`, [shopOrderId]);
    const [order] = await withOrderFacts(client, locked.rows);
    if (!order || (userId && order.user_id !== userId)) throw new ApiException(404, 'SHOP_ORDER_NOT_FOUND');
    const status = effectiveStatus(order);
    if (status !== order.status) {
      await client.query(`UPDATE mod_shop.shop_order SET status = $2, updated_at = now() WHERE id = $1`, [order.id, status]);
    }
    return { ...order, status };
  }

  private async lockReturn(client: PoolClient, returnId: string): Promise<ReturnRow> {
    const found = await client.query<ReturnRow>(`SELECT * FROM mod_shop.return_request WHERE id = $1 FOR UPDATE`, [returnId]);
    if (!found.rows[0]) throw new ApiException(404, 'RETURN_NOT_FOUND');
    return found.rows[0];
  }

  private async returnView(returnId: string): Promise<ReturnView> {
    const [view] = await returnViews(this.pool, 'WHERE id = $1', [returnId]);
    if (!view) throw new ApiException(404, 'RETURN_NOT_FOUND');
    return view;
  }

  private async staffView(shopOrderId: string): Promise<AdminShopOrder> {
    requireUuid(shopOrderId, 'SHOP_ORDER_NOT_FOUND');
    const found = await this.pool.query<ShopOrderRow>(`SELECT * FROM mod_shop.shop_order WHERE id = $1`, [shopOrderId]);
    const [row] = await withOrderFacts(this.pool, found.rows);
    if (!row) throw new ApiException(404, 'SHOP_ORDER_NOT_FOUND');
    return this.forStaff(row, (await itemsOf(this.pool, [row.id])).get(row.id) ?? []);
  }

  /** Staff never see the pickup code: the collector has to bring it. */
  private forStaff(row: OrderedRow, items: ItemRow[]): AdminShopOrder {
    const view: ShopOrderView = presentShopOrder(row, items);
    return { ...view, pickupCode: null, buyerUserId: row.user_id, address: null };
  }

  private async publish(client: PoolClient, name: string, order: ShopOrderRow, extra: Record<string, string> = {}): Promise<void> {
    await this.events.publish(
      name,
      {
        shopOrderId: order.id,
        orderId: order.order_id,
        buyerUserId: order.user_id,
        method: order.method,
        occurredAt: new Date().toISOString(),
        ...extra,
      },
      client,
    );
  }

  private async publishReturn(client: PoolClient, name: string, request: ReturnRow): Promise<void> {
    await this.events.publish(
      name,
      {
        returnId: request.id,
        shopOrderId: request.shop_order_id,
        orderId: request.order_id,
        buyerUserId: request.user_id,
        kind: request.kind,
        occurredAt: new Date().toISOString(),
      },
      client,
    );
  }

  private async record(client: PoolClient, adminId: string, action: string, targetType: string, targetId: string): Promise<void> {
    await this.audit.append({ actorType: 'admin', actorId: adminId, action, targetType, targetId, metadata: {}, client });
  }
}

function invalidState(): ApiException {
  return new ApiException(409, 'FULFILMENT_STATE_INVALID');
}
