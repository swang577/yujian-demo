import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { withTransaction } from '../../core/kernel/db/tx';
import {
  ExtensionRegistry,
  type CheckoutLineProvider,
  type CheckoutPriceInput,
  type CheckoutPricedLine,
  type DisplayStatus,
} from '../../core/kernel/extension-points';
import { LIVE_LISTING } from './shop.catalog.service';
import { ITEM_LINE, SHIPPING_LINE } from './shop.policy';
import { lockItems, moveStock } from './shop.stock';

const AWAITING: DisplayStatus = { key: 'shop.awaiting_fulfilment', zh: '待发货', en: 'Being prepared' };

/**
 * A plain admin refund must not run beside the shop's own cancel or return, nor give a whole item back while the parcel
 * is still going to be sent.
 */
async function adminBlock(pool: Pool, orderId: string, itemGone: boolean): Promise<string | null> {
  const found = await pool.query(
    `SELECT 1 FROM mod_shop.shop_order AS o
     WHERE o.order_id = $1 AND (o.status = 'cancelling' OR $2 AND o.status IN ('awaiting_payment', 'paid', 'picking', 'ready_for_pickup'))
     UNION ALL SELECT 1 FROM mod_shop.return_request WHERE order_id = $1 AND status = 'refunding'`,
    [orderId, itemGone],
  );
  return found.rowCount ? 'REFUND_USE_FULFILMENT_ACTION' : null;
}

/**
 * The reservation is made inside the order transaction by checkout, so `hold` has nothing left to do; `release` and
 * `confirm` undo and restore it.
 */
class ShopItemLine implements CheckoutLineProvider {
  readonly type = ITEM_LINE;
  readonly moduleId = 'shop';
  readonly moduleCheckoutOnly = true;

  constructor(private readonly pool: Pool) {}

  async priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    const found = await this.pool.query<{
      price_fen: number;
      name_zh: string;
      brand: string;
      size_label: string | null;
      product_id: string;
      variant_id: string;
      sku: string;
    }>(
      `SELECT l.price_fen, p.name_zh, b.name_zh AS brand, v.size_label, l.product_id, l.variant_id, v.sku
       FROM ${LIVE_LISTING} WHERE l.status = 'published' AND l.id = $1`,
      [input.refId],
    );
    const listing = found.rows[0];
    if (!listing || !input.refId) throw new Error('listing unavailable');
    return {
      unitPriceFen: listing.price_fen,
      title: listing.name_zh,
      subtitle: [listing.brand, listing.size_label].filter(Boolean).join(' '),
      displayStatus: AWAITING,
      autoFulfill: false,
      refType: 'shop_listing',
      refId: input.refId,
      memberId: null,
      // `productId` lets a buyer review what they bought. Not `gearProductId`: gear-locker reads that as a purchase
      // for a named family member, which a shop order does not have.
      metadata: { listingId: input.refId, productId: listing.product_id, variantId: listing.variant_id, sku: listing.sku },
    };
  }

  async hold(): Promise<void> {}

  /** Normally a no-op: it only re-reserves when an earlier failed confirmation had released the goods. */
  async confirm(refId: string, orderId: string): Promise<void> {
    await this.each(refId, orderId, async (client, order, item) => {
      if (item.stock_state !== 'released') return;
      await moveStock(client, {
        locationId: order.location_id,
        variantId: item.variant_id,
        kind: 'reserve',
        onHand: 0,
        reserved: item.quantity,
        refType: 'shop_order_item',
        refId: item.id,
      });
      await client.query(`UPDATE mod_shop.shop_order_item SET stock_state = 'reserved' WHERE id = $1`, [item.id]);
    });
  }

  async release(refId: string, context?: { orderId: string }): Promise<void> {
    if (!context) return;
    await this.each(refId, context.orderId, async (client, order, item) => {
      if (item.stock_state !== 'reserved') return;
      // Commerce also releases after a confirmation it rolled back; by then another delivery may have taken the money.
      const paid = await client.query(`SELECT 1 FROM core_commerce."order" WHERE id = $1 AND status <> 'pending_payment'`, [
        context.orderId,
      ]);
      if (paid.rowCount !== 0) return;
      await moveStock(client, {
        locationId: order.location_id,
        variantId: item.variant_id,
        kind: 'release',
        onHand: 0,
        reserved: -item.quantity,
        refType: 'shop_order_item',
        refId: item.id,
      });
      await client.query(`UPDATE mod_shop.shop_order_item SET stock_state = 'released' WHERE id = $1`, [item.id]);
    });
  }

  async refundPolicy(): Promise<{ refundable: boolean }> {
    return { refundable: true };
  }

  adminRefundBlock(line: { orderId: string; lineLeftFen: number; orderLeftFen: number }): Promise<string | null> {
    // Refunding the whole order stops it (`stopForRefund`), so only a part of it can leave a parcel behind.
    return adminBlock(this.pool, line.orderId, line.lineLeftFen === 0 && line.orderLeftFen > 0);
  }

  private async each(
    listingId: string,
    orderId: string,
    work: (
      client: PoolClient,
      order: { id: string; location_id: string },
      item: Awaited<ReturnType<typeof lockItems>>[number],
    ) => Promise<void>,
  ): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      const found = await client.query<{ id: string; location_id: string }>(
        `SELECT id, location_id FROM mod_shop.shop_order WHERE order_id = $1 AND kind = 'sale'`,
        [orderId],
      );
      const order = found.rows[0];
      if (!order) return;
      for (const item of await lockItems(client, order.id)) {
        if (item.listing_id === listingId) await work(client, order, item);
      }
    });
  }
}

/** The flat fee checkout quoted, as a line of its own so it is refunded only when it is meant to be. */
class ShopShippingLine implements CheckoutLineProvider {
  readonly type = SHIPPING_LINE;
  readonly moduleId = 'shop';
  readonly moduleCheckoutOnly = true;

  constructor(private readonly pool: Pool) {}

  async priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    const found = await this.pool.query<{ shipping_fee_fen: number }>(
      `SELECT shipping_fee_fen FROM mod_shop.checkout_quote WHERE id = $1 AND user_id = $2`,
      [input.refId, input.buyerUserId],
    );
    const quote = found.rows[0];
    if (!quote || input.quantity !== 1) throw new Error('no shipping quote');
    return {
      unitPriceFen: quote.shipping_fee_fen,
      title: '运费',
      subtitle: 'Shipping',
      displayStatus: AWAITING,
      autoFulfill: false,
      refType: 'shop_shipping',
      refId: input.refId,
      memberId: null,
      metadata: {},
    };
  }

  async hold(): Promise<void> {}
  async confirm(): Promise<void> {}
  async release(): Promise<void> {}

  async refundPolicy(): Promise<{ refundable: boolean }> {
    return { refundable: true };
  }

  adminRefundBlock(line: { orderId: string }): Promise<string | null> {
    return adminBlock(this.pool, line.orderId, false);
  }
}

@Injectable()
export class ShopCheckoutLines implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.extensions.registerCheckoutLine(new ShopItemLine(this.pool));
    this.extensions.registerCheckoutLine(new ShopShippingLine(this.pool));
  }
}
