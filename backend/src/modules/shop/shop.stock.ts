import type { PoolClient } from 'pg';
import { ApiException } from '../../core/kernel/http/api.exception';

export type MovementKind =
  | 'receipt'
  | 'adjustment'
  | 'transfer_out'
  | 'transfer_in'
  | 'reserve'
  | 'release'
  | 'fulfil'
  | 'return_restock';

export interface Movement {
  locationId: string;
  variantId: string;
  kind: MovementKind;
  onHand: number;
  reserved: number;
  refType?: string;
  refId?: string;
  actorId?: string;
  note?: string;
}

/**
 * The only way stock changes. The update is conditional, so it holds `0 <= reserved <= on_hand` under concurrency
 * (a second writer waits on the row and re-checks), and the movement commits with it.
 */
export async function moveStock(client: PoolClient, movement: Movement): Promise<void> {
  const { locationId, variantId, onHand, reserved } = movement;
  await client.query(
    `INSERT INTO mod_shop.stock_level (location_id, variant_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [locationId, variantId],
  );
  const updated = await client.query(
    `UPDATE mod_shop.stock_level SET on_hand = on_hand + $3, reserved = reserved + $4
     WHERE location_id = $1 AND variant_id = $2 AND reserved + $4 >= 0 AND on_hand + $3 >= reserved + $4`,
    [locationId, variantId, onHand, reserved],
  );
  if (updated.rowCount !== 1) throw new ApiException(409, 'OUT_OF_STOCK');
  await client.query(
    `INSERT INTO mod_shop.stock_movement
      (location_id, variant_id, kind, on_hand_delta, reserved_delta, ref_type, ref_id, actor_id, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      locationId,
      variantId,
      movement.kind,
      onHand,
      reserved,
      movement.refType ?? null,
      movement.refId ?? null,
      movement.actorId ?? null,
      movement.note ?? null,
    ],
  );
}

export interface ItemRow {
  id: string;
  shop_order_id: string;
  listing_id: string;
  variant_id: string;
  product_id: string;
  title: string;
  subtitle: string;
  quantity: number;
  unit_price_fen: number;
  line_ref: string;
  stock_state: 'reserved' | 'released' | 'fulfilled';
}

/** Items in one fixed order, so two transactions never take the same stock rows in opposite orders. */
export async function lockItems(client: PoolClient, shopOrderId: string): Promise<ItemRow[]> {
  const rows = await client.query<ItemRow>(
    `SELECT * FROM mod_shop.shop_order_item WHERE shop_order_id = $1 ORDER BY variant_id, id FOR UPDATE`,
    [shopOrderId],
  );
  return rows.rows;
}

/** Gives the reservation back (`released`) or takes the goods off the shelf (`fulfilled`). */
export async function settleStock(
  client: PoolClient,
  order: { id: string; location_id: string },
  to: 'released' | 'fulfilled',
  actorId?: string,
): Promise<void> {
  for (const item of await lockItems(client, order.id)) {
    // Goods of an order that is leaving must come off the shelf even if a failed confirmation had let them go.
    const unreserved = to === 'fulfilled' && item.stock_state === 'released';
    if (item.stock_state !== 'reserved' && !unreserved) continue;
    await moveStock(client, {
      locationId: order.location_id,
      variantId: item.variant_id,
      kind: to === 'released' ? 'release' : 'fulfil',
      onHand: to === 'released' ? 0 : -item.quantity,
      reserved: unreserved ? 0 : -item.quantity,
      refType: 'shop_order_item',
      refId: item.id,
      actorId,
    });
    await client.query(`UPDATE mod_shop.shop_order_item SET stock_state = $2 WHERE id = $1`, [item.id, to]);
  }
}
