import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import {
  ExtensionRegistry,
  type CheckoutHoldContext,
  type CheckoutLineProvider,
  type CheckoutPriceInput,
  type CheckoutPricedLine,
} from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { cancelEntries, confirmationPublished, lockDivisions, lockEvent, promote } from './events.engine';
import { EVENT_LINE_TYPE, PAYMENT_HOLD_SECONDS } from './events.policy';
import type { EventRow } from './events.rows';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Places of one registration that can be put on a new order now. */
const PAYABLE = `status IN ('pending_payment', 'offered') AND order_id IS NULL AND fee_fen > 0 AND expires_at > now()`;

interface OrderedEntry {
  id: string;
  division_id: string;
  status: string;
  fee_fen: number;
  paid_at: Date | null;
}

/**
 * The C8 line `event_entry`: one registration, one line, priced only from the fee snapshots on its entries. Every
 * method takes the locks in the usual order (event, divisions, entries) and never waits on a commerce lock. Commerce
 * calls it with only a registration id, so it works on the service connection.
 */
@Injectable()
export class EventEntryCheckout implements CheckoutLineProvider, OnModuleInit {
  readonly type = EVENT_LINE_TYPE;
  readonly moduleId = 'events';
  readonly soleLine = true;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.extensions.registerCheckoutLine(this);
  }

  async priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    const { refId, buyerUserId } = input;
    if (!refId || !UUID_RE.test(refId) || !buyerUserId || input.quantity !== 1) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
    const found = await this.pool.query<{ event_id: string; title: string; status: string; hidden: boolean }>(
      `SELECT r.event_id, e.title, e.status, e.hidden FROM mod_events.registration AS r
         JOIN mod_events.event AS e ON e.id = r.event_id
       WHERE r.id = $1 AND r.owner_user_id = $2`,
      [refId, buyerUserId],
    );
    const registration = found.rows[0];
    if (!registration || registration.status !== 'published' || registration.hidden) {
      throw new ApiException(422, 'LINE_PROVIDER_ERROR');
    }
    const entries = await this.pool.query<{ id: string; fee_fen: number; division: string; live_order: boolean }>(
      `SELECT x.id, x.fee_fen, d.name AS division,
              EXISTS (SELECT 1 FROM mod_events.entry AS o
                      WHERE o.registration_id = x.registration_id AND o.status = 'pending_payment' AND o.order_id IS NOT NULL) AS live_order
       FROM (SELECT * FROM mod_events.entry WHERE registration_id = $1 AND ${PAYABLE}) AS x
         JOIN mod_events.division AS d ON d.id = x.division_id
       ORDER BY x.id`,
      [refId],
    );
    if (entries.rows.length === 0 || entries.rows.some((row) => row.live_order)) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
    return {
      unitPriceFen: entries.rows.reduce((sum, row) => sum + row.fee_fen, 0),
      title: `${registration.title} 报名费`,
      subtitle: [...new Set(entries.rows.map((row) => row.division))].join('、').slice(0, 120),
      displayStatus: { key: 'events.entry.paid', zh: '报名已支付', en: 'Entry paid' },
      autoFulfill: false,
      holdTtlSeconds: PAYMENT_HOLD_SECONDS,
      refType: 'event_registration',
      refId,
      memberId: null,
      metadata: { eventId: registration.event_id, registrationId: refId, entryIds: entries.rows.map((row) => row.id) },
    };
  }

  /** Puts the places on the order. From here only commerce expires them. */
  async hold(refId: string, context?: CheckoutHoldContext): Promise<void> {
    if (!context) throw new ApiException(409, 'HOLD_FAILED');
    await this.within(refId, async (client, event) => {
      const held = await client.query<{ id: string; fee_fen: number }>(
        `SELECT id, fee_fen FROM mod_events.entry
         WHERE registration_id = $1 AND ${PAYABLE}
           AND NOT EXISTS (SELECT 1 FROM mod_events.entry AS o
                           WHERE o.registration_id = $1 AND o.status = 'pending_payment' AND o.order_id IS NOT NULL)
         FOR UPDATE`,
        [refId],
      );
      const total = held.rows.reduce((sum, row) => sum + row.fee_fen, 0);
      // A place may have gone between pricing and holding: never hold for an amount that no longer matches.
      if (event.status !== 'published' || held.rows.length === 0 || total !== context.amountFen) {
        throw new ApiException(409, 'HOLD_FAILED');
      }
      await client.query(
        `UPDATE mod_events.entry SET status = 'pending_payment', order_id = $2, expires_at = $3, version = version + 1,
           offer_expires_at = CASE WHEN status = 'offered' THEN expires_at ELSE offer_expires_at END
         WHERE id = ANY($1::uuid[])`,
        [held.rows.map((row) => row.id), context.orderId, context.expiresAt],
      );
    });
  }

  /**
   * The money for this order is arriving. Held places are confirmed; a place that was given up before the payment
   * landed is marked for refund, so this never refuses a payment it can account for.
   */
  async confirm(refId: string, orderId: string): Promise<void> {
    await this.within(refId, async (client, event) => {
      const entries = await this.ordered(client, refId, orderId);
      if (entries.length === 0) throw new ApiException(409, 'HOLD_FAILED');
      for (const entry of entries) {
        if (entry.status === 'pending_payment') {
          await client.query(
            `UPDATE mod_events.entry SET status = 'confirmed', paid_at = now(), expires_at = NULL, version = version + 1 WHERE id = $1`,
            [entry.id],
          );
          await confirmationPublished(client, this.events, event, entry);
        } else if (entry.status === 'cancelled' && !entry.paid_at) {
          await client.query(`UPDATE mod_events.entry SET paid_at = now(), refund_status = 'requested' WHERE id = $1`, [entry.id]);
        }
      }
    });
  }

  /** The order is gone: its unpaid places are freed, or kept unordered when only another place was given up. */
  async release(refId: string, context?: { orderId: string }): Promise<void> {
    const orderId = context?.orderId;
    if (!orderId) return;
    await this.within(refId, async (client, event) => {
      const held = (await this.ordered(client, refId, orderId)).filter((entry) => entry.status === 'pending_payment');
      if (held.length === 0) return;
      // An offer outlives an abandoned checkout: the place goes back to being offered until its own deadline.
      const restored = await client.query<{ id: string }>(
        `UPDATE mod_events.entry SET status = 'offered', order_id = NULL, expires_at = offer_expires_at, version = version + 1
         WHERE id = ANY($1::uuid[]) AND offer_expires_at > now() RETURNING id`,
        [held.map((entry) => entry.id)],
      );
      const back = new Set(restored.rows.map((row) => row.id));
      const unpaid = held.filter((entry) => !back.has(entry.id));
      if (unpaid.length === 0) return;
      const kept = await client.query(
        // An order that was rolled back never existed; a voided one was cancelled for the sake of another place.
        `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM core_commerce."order" WHERE id = $2)
         UNION ALL SELECT 1 FROM mod_events.registration WHERE id = $1 AND void_order_id = $2`,
        [refId, orderId],
      );
      if (kept.rows.length > 0) {
        await client.query(`UPDATE mod_events.entry SET order_id = NULL WHERE id = ANY($1::uuid[])`, [unpaid.map((entry) => entry.id)]);
        return;
      }
      await cancelEntries(client, this.events, event, unpaid.map((entry) => entry.id), 'payment_timeout', { releasing: true });
      await promote(client, this.events, event, unpaid.map((entry) => entry.division_id));
    });
  }

  /** Refunds are started by this module (or an admin); the line may be refunded up to what was paid. */
  refundPolicy(): Promise<{ refundable: boolean }> {
    return Promise.resolve({ refundable: true });
  }

  private async within(registrationId: string, work: (client: PoolClient, event: EventRow) => Promise<void>): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      const found = await client.query<{ event_id: string }>(`SELECT event_id FROM mod_events.registration WHERE id = $1`, [
        registrationId,
      ]);
      const registration = found.rows[0];
      if (!registration) throw new ApiException(409, 'HOLD_FAILED');
      const event = await lockEvent(client, registration.event_id, 'SHARE');
      if (!event) throw new ApiException(409, 'HOLD_FAILED');
      const divisions = await client.query<{ division_id: string }>(
        `SELECT DISTINCT division_id FROM mod_events.entry WHERE registration_id = $1`,
        [registrationId],
      );
      await lockDivisions(
        client,
        event.id,
        divisions.rows.map((row) => row.division_id),
      );
      await work(client, event);
    });
  }

  private async ordered(client: PoolClient, registrationId: string, orderId: string): Promise<OrderedEntry[]> {
    const rows = await client.query<OrderedEntry>(
      `SELECT id, division_id, status, fee_fen, paid_at FROM mod_events.entry
       WHERE registration_id = $1 AND order_id = $2 ORDER BY id FOR UPDATE`,
      [registrationId, orderId],
    );
    return rows.rows;
  }
}
