/**
 * What a booking's own lifecycle does to the money other people put into it. Every function runs inside a transaction
 * that already holds the booking row lock, under the module's row level security role.
 */
import type { Pool, PoolClient } from 'pg';
import type { EventBus } from '../../core/kernel/events/event-bus';
import { ApiException } from '../../core/kernel/http/api.exception';

interface EndedRow {
  id: string;
  user_id: string;
  amount_fen: number;
  status: string;
}

export async function publishMoneyDue(events: EventBus, client: PoolClient, booking: { id: string; tenantId: string }): Promise<void> {
  await events.publish('court_share.money_due', { bookingId: booking.id, tenantId: booking.tenantId, occurredAt: new Date().toISOString() }, client);
}

/**
 * The booking is over. Unless the money is forfeited everyone who paid towards it is owed theirs back, and nothing
 * more goes to the organiser: the booking's own refund returns the rest of what they paid. A forfeit keeps it all, so
 * returns already earned by the organiser stay owed.
 */
export async function endShares(
  events: EventBus,
  client: PoolClient,
  booking: { id: string; tenantId: string; buyerUserId: string | null },
  forfeited: boolean,
  byVenue = false,
): Promise<void> {
  await client.query(`UPDATE mod_court_booking.court_booking SET share_places = NULL, list_price_fen = NULL WHERE id = $1`, [booking.id]);
  await client.query(`UPDATE mod_court_booking.court_share SET status = 'lapsed', ended_at = now() WHERE booking_id = $1 AND status = 'pending'`, [
    booking.id,
  ]);
  const paid = await client.query<EndedRow>(
    `SELECT id, user_id, amount_fen, status FROM mod_court_booking.court_share
     WHERE booking_id = $1 AND status IN ('paid', 'left') ORDER BY id FOR UPDATE`,
    [booking.id],
  );
  if (paid.rows.length === 0) return;
  if (!forfeited) {
    await client.query(
      `UPDATE mod_court_booking.court_share
       SET status = 'refund_due', payout = CASE WHEN payout = 'held' THEN 'void' ELSE payout END, ended_at = now()
       WHERE booking_id = $1 AND status IN ('paid', 'left')`,
      [booking.id],
    );
  }
  for (const share of paid.rows) {
    // Whoever now owns a transferred booking hears about it from the booking's own message.
    if (share.user_id === booking.buyerUserId) continue;
    await events.publish(
      'court_share.ended',
      {
        bookingId: booking.id,
        tenantId: booking.tenantId,
        shareId: share.id,
        userId: share.user_id,
        ownerUserId: booking.buyerUserId,
        amountFen: share.amount_fen,
        reason: 'booking_cancelled',
        refunded: !forfeited,
        byVenue,
        occurredAt: new Date().toISOString(),
      },
      client,
    );
  }
  await publishMoneyDue(events, client, booking);
}

/**
 * Why the owner may not give this booking up once it is past the cancel cutoff: somebody else holds a paid place and
 * would lose the court and their money. A place already left is forfeited by its own holder and does not count.
 */
export async function forfeitBlocker(db: Pool | PoolClient, bookingId: string): Promise<'BOOKING_HAS_JOINERS' | null> {
  // Money the platform has taken counts even before its `order.paid` has reached this module.
  const found = await db.query(
    `SELECT 1 FROM mod_court_booking.court_share AS s
     WHERE s.booking_id = $1 AND s.kind = 'share'
       AND (s.status = 'paid' OR (s.status IN ('pending', 'lapsed')
            AND EXISTS (SELECT 1 FROM core_commerce."order" AS o WHERE o.id = s.order_id AND o.status = 'paid')))
     LIMIT 1`,
    [bookingId],
  );
  return found.rows.length > 0 ? 'BOOKING_HAS_JOINERS' : null;
}

/** A booking others have paid towards, or could pay for, cannot be moved under them. */
export async function assertUnshared(client: PoolClient, bookingId: string): Promise<void> {
  const found = await client.query(
    `SELECT 1 FROM mod_court_booking.court_booking AS b
     WHERE b.id = $1 AND (b.share_places IS NOT NULL OR b.list_price_fen IS NOT NULL OR b.payer_user_id IS NOT NULL
       OR EXISTS (SELECT 1 FROM mod_court_booking.court_share AS s WHERE s.booking_id = b.id
                  AND (s.status IN ('paid', 'left') OR (s.status = 'pending' AND s.expires_at > now()))))`,
    [bookingId],
  );
  if (found.rows.length > 0) throw new ApiException(409, 'BOOKING_SHARED');
}
