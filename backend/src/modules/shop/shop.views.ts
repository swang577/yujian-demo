import type { Pool, PoolClient } from 'pg';
import type { ReturnView, ShopOrderView } from './shop.dto';
import { type FulfilmentStatus, returnable, returnDeadline } from './shop.policy';
import type { ItemRow } from './shop.stock';

type Db = Pool | PoolClient;

export interface ShopOrderRow {
  id: string;
  user_id: string;
  order_id: string;
  kind: 'sale' | 'exchange';
  method: 'shipping' | 'pickup';
  status: FulfilmentStatus;
  location_id: string;
  address_field_id: string | null;
  goods_fen: number;
  shipping_fee_fen: number;
  carrier: string | null;
  tracking_no: string | null;
  pickup_code: string | null;
  cancel_refunds: { type: string; refId: string; amountFen: number }[] | null;
  created_at: Date;
  shipped_at: Date | null;
  ready_at: Date | null;
  completed_at: Date | null;
}

export type OrderedRow = ShopOrderRow & { order_no: string; order_status: string; expires_at: Date };

/** Commerce is the truth for payment: the fulfilment row may not have heard of it yet. */
export function effectiveStatus(row: { status: FulfilmentStatus; order_status: string }): FulfilmentStatus {
  if (row.status !== 'awaiting_payment') return row.status;
  if (row.order_status === 'cancelled') return 'cancelled';
  if (row.order_status === 'pending_payment') return 'awaiting_payment';
  return 'paid';
}

/** Buyers read these under row level security, which has no grant on commerce: the order facts come on the service role. */
export async function withOrderFacts(service: Db, rows: ShopOrderRow[]): Promise<OrderedRow[]> {
  if (rows.length === 0) return [];
  const found = await service.query<{ id: string; order_no: string; status: string; expires_at: Date }>(
    `SELECT id, order_no, status, expires_at FROM core_commerce."order" WHERE id = ANY($1::uuid[])`,
    [rows.map((row) => row.order_id)],
  );
  const facts = new Map(found.rows.map((row) => [row.id, row]));
  return rows.map((row) => {
    const order = facts.get(row.order_id);
    return { ...row, order_no: order?.order_no ?? '', order_status: order?.status ?? '', expires_at: order?.expires_at ?? row.created_at };
  });
}

export async function itemsOf(db: Db, shopOrderIds: readonly string[]): Promise<Map<string, ItemRow[]>> {
  const map = new Map<string, ItemRow[]>();
  if (shopOrderIds.length === 0) return map;
  const rows = await db.query<ItemRow>(
    `SELECT * FROM mod_shop.shop_order_item WHERE shop_order_id = ANY($1::uuid[]) ORDER BY title, id`,
    [shopOrderIds],
  );
  for (const row of rows.rows) {
    const list = map.get(row.shop_order_id) ?? [];
    list.push(row);
    map.set(row.shop_order_id, list);
  }
  return map;
}

export function presentShopOrder(row: OrderedRow, items: ItemRow[]): ShopOrderView {
  const status = effectiveStatus(row);
  const iso = (value: Date | null) => (value ? new Date(value).toISOString() : null);
  return {
    id: row.id,
    orderId: row.order_id,
    orderNo: row.order_no,
    kind: row.kind,
    method: row.method,
    status,
    locationId: row.location_id,
    goodsFen: row.goods_fen,
    shippingFeeFen: row.shipping_fee_fen,
    carrier: row.carrier,
    trackingNo: row.tracking_no,
    pickupCode: status === 'ready_for_pickup' ? row.pickup_code : null,
    items: items.map((item) => ({
      id: item.id,
      listingId: item.listing_id,
      productId: item.product_id,
      variantId: item.variant_id,
      title: item.title,
      subtitle: item.subtitle,
      quantity: item.quantity,
      unitPriceFen: item.unit_price_fen,
    })),
    createdAt: new Date(row.created_at).toISOString(),
    payBy: status === 'awaiting_payment' ? iso(row.expires_at) : null,
    shippedAt: iso(row.shipped_at),
    readyAt: iso(row.ready_at),
    completedAt: iso(row.completed_at),
    returnDeadline: returnable(status) && row.completed_at ? returnDeadline(new Date(row.completed_at)).toISOString() : null,
  };
}

export async function returnViews(db: Db, where: string, params: unknown[]): Promise<ReturnView[]> {
  const rows = await db.query<{
    id: string;
    shop_order_id: string;
    order_id: string;
    kind: 'return' | 'exchange';
    status: ReturnView['status'];
    reason: string;
    reject_reason: string | null;
    replacement_order_id: string | null;
    platform_fault: boolean;
    shipping_refund_fen: number;
    created_at: Date;
  }>(`SELECT * FROM mod_shop.return_request ${where}`, params);
  if (rows.rows.length === 0) return [];
  const items = await db.query<{
    return_id: string;
    item_id: string;
    quantity: number;
    exchange_listing_id: string | null;
    unit_price_fen: number;
  }>(
    `SELECT r.return_id, r.item_id, r.quantity, r.exchange_listing_id, i.unit_price_fen
     FROM mod_shop.return_item AS r JOIN mod_shop.shop_order_item AS i ON i.id = r.item_id
     WHERE r.return_id = ANY($1::uuid[]) ORDER BY r.item_id`,
    [rows.rows.map((row) => row.id)],
  );
  return rows.rows.map((row) => {
    const own = items.rows.filter((item) => item.return_id === row.id);
    return {
      id: row.id,
      shopOrderId: row.shop_order_id,
      orderId: row.order_id,
      kind: row.kind,
      status: row.status,
      reason: row.reason,
      rejectReason: row.reject_reason,
      replacementShopOrderId: row.replacement_order_id,
      refundFen: row.kind === 'return' && row.status !== 'rejected' && row.status !== 'cancelled' ? own.reduce((sum, item) => sum + item.unit_price_fen * item.quantity, row.shipping_refund_fen) : 0,
      platformFault: row.platform_fault,
      shippingRefundFen: row.shipping_refund_fen,
      items: own.map((item) => ({ itemId: item.item_id, quantity: item.quantity, exchangeListingId: item.exchange_listing_id })),
      createdAt: new Date(row.created_at).toISOString(),
    };
  });
}
