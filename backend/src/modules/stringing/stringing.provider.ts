import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import {
  ExtensionRegistry,
  type CheckoutHoldContext,
  type CheckoutLineProvider,
  type CheckoutPriceInput,
  type CheckoutPricedLine,
} from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { OPEN_VENUE } from './stringing.catalog.service';
import { LINE_TYPE, PAYMENT_HOLD_SECONDS, REF_TYPE } from './stringing.policy';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The C8 line `stringing`: one unpaid order, one line, at the prices the order was made with. The order is marked paid
 * by the `order.paid` consumer, so a confirmation that commerce rolls back leaves nothing to undo.
 */
@Injectable()
export class StringingCheckout implements CheckoutLineProvider, OnModuleInit {
  readonly type = LINE_TYPE;
  readonly moduleId = 'stringing';
  readonly soleLine = true;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.extensions.registerCheckoutLine(this);
  }

  async priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    const { refId, buyerUserId } = input;
    if (!refId || !UUID_RE.test(refId) || !buyerUserId || input.quantity !== 1) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
    const found = await this.pool.query<{
      tenant_id: string;
      location_id: string;
      member_id: string | null;
      string_name: string;
      tension_lbs: string;
      total_fen: number;
    }>(
      `SELECT j.tenant_id, j.location_id, j.member_id, j.string_name, j.tension_lbs, j.total_fen
       FROM mod_stringing.job AS j JOIN mod_stringing.venue AS v ON v.location_id = j.location_id
       JOIN mod_stringing.string_option AS s ON s.id = j.string_option_id AND s.active
       WHERE j.id = $1 AND j.buyer_user_id = $2 AND j.status = 'awaiting_payment' AND j.pay_method = 'online'
         AND j.order_id IS NULL AND ${OPEN_VENUE}`,
      [refId, buyerUserId],
    );
    const job = found.rows[0];
    if (!job) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
    return {
      unitPriceFen: job.total_fen,
      title: '球拍穿线',
      subtitle: `${job.string_name} ${Number(job.tension_lbs)} 磅`.slice(0, 120),
      displayStatus: { key: 'stringing.awaiting_drop_off', zh: '待送拍', en: 'Drop off your racket' },
      autoFulfill: false,
      holdTtlSeconds: PAYMENT_HOLD_SECONDS,
      refType: REF_TYPE,
      refId,
      memberId: job.member_id,
      metadata: { stringingOrderId: refId, tenantId: job.tenant_id, locationId: job.location_id },
    };
  }

  /** One live commerce order per stringing order, so it can never be paid twice. */
  async hold(refId: string, context?: CheckoutHoldContext): Promise<void> {
    if (!context) throw new ApiException(409, 'HOLD_FAILED');
    const held = await this.pool.query(
      // `order_id` alone is not enough: a failed payment callback lets the hold go while that order can still be paid.
      `UPDATE mod_stringing.job AS j SET order_id = $2, updated_at = now()
       WHERE j.id = $1 AND j.status = 'awaiting_payment' AND j.order_id IS NULL AND j.total_fen = $3
         AND NOT EXISTS (SELECT 1 FROM core_commerce."order" AS o JOIN core_commerce.order_line AS l ON l.order_id = o.id
           WHERE o.buyer_user_id = j.buyer_user_id AND o.status = 'pending_payment' AND o.id <> $2
             AND l.line_type = $4 AND l.ref_id = j.id::text)`,
      [refId, context.orderId, context.amountFen, LINE_TYPE],
    );
    if (held.rowCount !== 1) throw new ApiException(409, 'HOLD_FAILED');
  }

  async confirm(): Promise<void> {}

  /** The commerce order is gone: the stringing order can be paid again until it is closed as unpaid. */
  async release(refId: string, context?: { orderId: string }): Promise<void> {
    if (!context) return;
    await this.pool.query(
      `UPDATE mod_stringing.job SET order_id = NULL, updated_at = now()
       WHERE id = $1 AND order_id = $2 AND status = 'awaiting_payment'
         AND NOT EXISTS (SELECT 1 FROM core_commerce."order" WHERE id = $2 AND status NOT IN ('pending_payment', 'cancelled'))`,
      [refId, context.orderId],
    );
  }

  /** Refunds are started by this module (or an admin); the line may be refunded up to what was paid. */
  refundPolicy(): Promise<{ refundable: boolean }> {
    return Promise.resolve({ refundable: true });
  }

  async adminRefundBlock(line: { orderId: string; refId: string | null }): Promise<string | null> {
    const busy = await this.pool.query(
      `SELECT 1 FROM mod_stringing.job AS j WHERE j.id::text = $1 AND (j.status = 'cancelling'
         OR EXISTS (SELECT 1 FROM mod_stringing.complaint WHERE job_id = j.id AND refund_status = 'pending'))`,
      [line.refId],
    );
    return busy.rowCount ? 'REFUND_USE_FULFILMENT_ACTION' : null;
  }
}
