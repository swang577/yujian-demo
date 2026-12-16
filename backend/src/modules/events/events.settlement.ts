import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { CommerceService } from '../../core/commerce/commerce.service';
import { PG_POOL } from '../../core/config/tokens';
import { ApiException } from '../../core/kernel/http/api.exception';
import { EVENT_LINE_TYPE } from './events.policy';

interface Due {
  id: string;
  fee_fen: number;
  order_id: string;
  registration_id: string;
  owner_user_id: string;
  order_status: string;
}

/**
 * The money side of cancellations, run after the cancelling transaction has committed: unpaid orders are cancelled and
 * owed fees are refunded. Everything it needs is stored (`refund_status`, `void_order_id`), so it can be interrupted
 * and repeated; the refund key makes a second send impossible.
 */
@Injectable()
export class EventsSettlement {
  private readonly logger = new Logger(EventsSettlement.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CommerceService) private readonly commerce: CommerceService,
  ) {}

  /** Never throws: the caller's cancellation has already happened, and the minute job tries again. */
  async run(eventId?: string): Promise<void> {
    try {
      await this.cancelVoidedOrders(eventId ?? null);
      await this.refundDue(eventId ?? null);
    } catch {
      this.logger.warn('event settlement deferred');
    }
  }

  private async cancelVoidedOrders(eventId: string | null): Promise<void> {
    const orders = await this.pool.query<{ id: string; buyer_user_id: string }>(
      `SELECT DISTINCT o.id, o.buyer_user_id FROM mod_events.registration AS r
         JOIN core_commerce."order" AS o ON o.id = r.void_order_id AND o.status = 'pending_payment'
       WHERE $1::uuid IS NULL OR r.event_id = $1::uuid
       LIMIT 200`,
      [eventId],
    );
    for (const order of orders.rows) {
      try {
        await this.commerce.cancelOrder(order.buyer_user_id, order.id);
      } catch (error) {
        // Paid or cancelled in the meantime: the payment path marks what is owed.
        this.logger.warn(`order ${order.id} not cancelled: ${code(error)}`);
      }
    }
  }

  private async refundDue(eventId: string | null): Promise<void> {
    const due = await this.pool.query<Due>(
      `SELECT e.id, e.fee_fen, e.order_id, e.registration_id, r.owner_user_id, o.status AS order_status
       FROM mod_events.entry AS e
         JOIN mod_events.registration AS r ON r.id = e.registration_id
         JOIN core_commerce."order" AS o ON o.id = e.order_id
       WHERE e.refund_status = 'requested' AND o.status <> 'pending_payment' AND ($1::uuid IS NULL OR e.event_id = $1::uuid)
         -- A refund the provider keeps refusing is retried by commerce, with its backoff.
         AND NOT EXISTS (SELECT 1 FROM core_commerce.refund AS f WHERE f.order_id = e.order_id
           AND f.status = 'pending' AND f.created_by <> 'system' AND (f.attempt_count >= 2 OR f.accepted_at IS NOT NULL))
       ORDER BY e.refund_attempted_at NULLS FIRST, e.id LIMIT 200`,
      [eventId],
    );
    for (const entry of due.rows) {
      try {
        await this.pool.query(`UPDATE mod_events.entry SET refund_attempted_at = clock_timestamp() WHERE id = $1`, [entry.id]);
        if (entry.order_status === 'cancelled') {
          // Never paid into this order (a late capture is refunded by commerce itself).
          await this.mark(entry.id, 'none');
        } else if (entry.order_status === 'refunded') {
          await this.mark(entry.id, 'done');
        } else {
          await this.refund(entry);
        }
      } catch (error) {
        this.logger.warn(`refund of entry ${entry.id} deferred: ${code(error)}`);
      }
    }
  }

  private async refund(entry: Due): Promise<void> {
    const send = (amountFen: number, key: string) =>
      this.commerce.refund(
        entry.owner_user_id,
        entry.order_id,
        { amountFen, reasonCode: 'event_entry_cancelled', reasonText: '活动报名取消退款' },
        { requestKey: key, line: { type: EVENT_LINE_TYPE, refId: entry.registration_id } },
      );
    const key = `events:entry:${entry.id}`;
    // A part refund whose send failed is finished first: its amount is already reserved, so it no longer shows as left.
    const unsent = await this.pool.query<{ amount_fen: number }>(
      `SELECT amount_fen FROM core_commerce.refund WHERE request_key = $1 AND status = 'pending'`,
      [`${key}:rest`],
    );
    if (unsent.rows[0]) {
      await send(unsent.rows[0].amount_fen, `${key}:rest`);
    } else {
      try {
        await send(entry.fee_fen, key);
      } catch (error) {
        if (code(error) !== 'REFUND_AMOUNT_EXCEEDS_REMAINING') throw error;
        // An admin already refunded part of this order: return what is left of the line, never more.
        const left = await this.pool.query<{ fen: number }>(
          `SELECT coalesce(sum(amount_fen - refunded_fen), 0)::int AS fen FROM core_commerce.order_line
           WHERE order_id = $1 AND line_type = $2 AND ref_id = $3`,
          [entry.order_id, EVENT_LINE_TYPE, entry.registration_id],
        );
        const amount = Math.min(entry.fee_fen, left.rows[0]?.fen ?? 0);
        if (amount > 0) await send(amount, `${key}:rest`);
        // An unsent admin refund may be what covers this place: stay owed until it has gone out.
        const open = await this.pool.query(
          `SELECT 1 FROM core_commerce.refund WHERE order_id = $1 AND status = 'pending' AND created_by = 'admin'
             AND (request_key IS NULL OR starts_with(request_key, 'admin:'))`,
          [entry.order_id],
        );
        if (open.rows.length > 0) return;
      }
    }
    await this.mark(entry.id, 'done');
  }

  private async mark(entryId: string, status: 'done' | 'none'): Promise<void> {
    await this.pool.query(`UPDATE mod_events.entry SET refund_status = $2 WHERE id = $1 AND refund_status = 'requested'`, [
      entryId,
      status,
    ]);
  }
}

function code(error: unknown): string {
  return error instanceof ApiException ? error.code : 'error';
}
