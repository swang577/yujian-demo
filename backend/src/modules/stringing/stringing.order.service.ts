import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { decodeCursor, encodeCursor } from '../../core/commerce/commerce.policy';
import { isOnItsWay } from '../../core/commerce/commerce.refund-state';
import { CommerceService } from '../../core/commerce/commerce.service';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry, type StoredValueRef } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { canonicalJson } from '../../core/kernel/openapi';
import { safeEqualText } from '../../core/kernel/security/hash';
import { ageYears } from '../../core/profiles/age';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { OPEN_VENUE } from './stringing.catalog.service';
import type { ComplaintInput, OrderInput, OrderView } from './stringing.dto';
import {
  addDays,
  addHours,
  ADULT_AGE,
  cancellable,
  cancelTerms,
  DRAFT_TTL_MS,
  LINE_TYPE,
  newPickupCode,
  REF_TYPE,
  STALE_HOLD_MS,
  COLLECT_ATTEMPTS,
  COLLECT_WINDOW_MS,
  type Status,
  STATUSES,
  tensionAllowed,
} from './stringing.policy';
import { asVenue, locationNames, requireKey, requireUuid } from './stringing.tx';

export interface JobRow {
  id: string;
  tenant_id: string;
  location_id: string;
  buyer_user_id: string;
  member_id: string | null;
  racket_description: string;
  string_name: string;
  tension_lbs: string;
  note: string | null;
  string_fee_fen: number;
  labour_fee_fen: number;
  total_fen: number;
  pay_method: 'online' | 'member_card';
  order_id: string | null;
  status: Status;
  refunded_fen: number;
  cancel_refund_fen: number;
  pickup_code: string | null;
  redo_count: number;
  turnaround_hours: number;
  collect_days: number;
  drop_off_by: Date | null;
  due_at: Date | null;
  collect_by: Date | null;
  paid_at: Date | null;
  received_at: Date | null;
  work_started_at: Date | null;
  ready_at: Date | null;
  collected_at: Date | null;
  cancelled_at: Date | null;
  request_hash: string;
  created_at: Date;
}

export type Canceller =
  | { type: 'member'; userId: string }
  | { type: 'staff'; actor: TenantContext }
  | { type: 'platform'; userId: string };

interface ComplaintRow {
  id: string;
  request_hash: string;
  refund_fen: number;
  refund_status: 'none' | 'pending' | 'done' | 'failed';
  /** Found by the key of a later request that resumed this refund. */
  resumed?: boolean;
}

const MANAGEMENT = new Set(['owner', 'manager']);
const REFUND_STOPS = new Set<Status>(['awaiting_payment', 'paid', 'received']);

/** An order from the price list to the counter: paying, the work, calling it off and putting it right. */
@Injectable()
export class StringingOrderService {
  private clock: () => Date = () => new Date();

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CommerceService) private readonly commerce: CommerceService,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  // ---- member

  /**
   * With `member_card` the card is charged here and the order is paid. With `online` it waits for the buyer to put a
   * `stringing` line on `POST /v1/orders` and pay it.
   */
  async create(userId: string, header: string | undefined, input: OrderInput): Promise<{ replayed: boolean; order: OrderView }> {
    const key = requireKey(header);
    const hash = createHash('sha256').update(canonicalJson(input)).digest('hex');
    const replay = await this.replay(userId, key, hash);
    if (replay) return { replayed: true, order: replay };
    await this.limits.hit(`stringing:order:${userId}`, 20, 60 * 60 * 1000, 'RATE_LIMITED');
    await this.assertAdult(userId);
    if (input.memberId) await this.assertHousehold(userId, input.memberId);

    const found = await this.pool.query<{
      tenant_id: string;
      location_id: string;
      brand: string;
      name: string;
      price_fen: number;
      tension_min_lbs: string;
      tension_max_lbs: string;
      labour_fee_fen: number;
      turnaround_hours: number;
      drop_off_days: number;
      collect_days: number;
    }>(
      `SELECT s.tenant_id, s.location_id, s.brand, s.name, s.price_fen, s.tension_min_lbs, s.tension_max_lbs,
              v.labour_fee_fen, v.turnaround_hours, v.drop_off_days, v.collect_days
       FROM mod_stringing.string_option AS s JOIN mod_stringing.venue AS v ON v.location_id = s.location_id
       WHERE s.id = $1 AND s.active AND ${OPEN_VENUE}`,
      [input.stringOptionId],
    );
    const option = found.rows[0];
    if (!option) throw new ApiException(409, 'STRINGING_UNAVAILABLE');
    if (!tensionAllowed(input.tensionLbs, Number(option.tension_min_lbs), Number(option.tension_max_lbs))) {
      throw new ApiException(422, 'TENSION_OUT_OF_RANGE');
    }
    const total = option.price_fen + option.labour_fee_fen;
    // Nothing to prepay means nothing to order here.
    if (total <= 0) throw new ApiException(409, 'STRINGING_UNAVAILABLE');
    // A member card is charged right here: never at a price other than the one the client showed.
    if (input.expectedTotalFen !== undefined && input.expectedTotalFen !== total) {
      throw new ApiException(409, 'STRINGING_PRICE_CHANGED');
    }
    const card = input.payMethod === 'member_card' ? this.storedValue() : null;
    const id = randomUUID();
    const now = this.clock();
    const created = await withTransaction(this.pool, async (client) => {
      const inserted = await client.query<JobRow>(
        `INSERT INTO mod_stringing.job
          (id, tenant_id, location_id, buyer_user_id, member_id, racket_description, string_option_id, string_name, tension_lbs,
           note, string_fee_fen, labour_fee_fen, total_fen, pay_method, status, turnaround_hours, drop_off_days, collect_days,
           idempotency_key, request_hash, paid_at, drop_off_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $23)
         ON CONFLICT (buyer_user_id, idempotency_key) DO NOTHING
         RETURNING *`,
        [
          id,
          option.tenant_id,
          option.location_id,
          userId,
          input.memberId ?? null,
          input.racketDescription,
          input.stringOptionId,
          `${option.brand} ${option.name}`,
          input.tensionLbs,
          input.note ?? null,
          option.price_fen,
          option.labour_fee_fen,
          total,
          input.payMethod,
          card ? 'paid' : 'awaiting_payment',
          option.turnaround_hours,
          option.drop_off_days,
          option.collect_days,
          key,
          hash,
          card ? now : null,
          card ? addDays(now, option.drop_off_days) : null,
          now,
        ],
      );
      const job = inserted.rows[0];
      if (!job) return false;
      if (card) {
        await card.charge(client, cardRef(job), total);
        await this.publish(client, 'stringing.order_paid', job);
      }
      return true;
    });
    if (!created) {
      const raced = await this.replay(userId, key, hash);
      if (raced) return { replayed: true, order: raced };
      throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
    }
    return { replayed: false, order: await this.mine(userId, id) };
  }

  async listMine(userId: string, query: { cursor?: string; limit?: string }): Promise<{ items: OrderView[]; nextCursor: string | null }> {
    return this.page(this.pool, 'buyer_user_id = $1', [userId], query, true);
  }

  async mine(userId: string, id: string): Promise<OrderView> {
    requireUuid(id);
    const found = await this.pool.query<JobRow>(`SELECT * FROM mod_stringing.job WHERE id = $1 AND buyer_user_id = $2`, [id, userId]);
    const [view] = await this.present(found.rows, true);
    if (!view) throw new ApiException(404, 'NOT_FOUND');
    return view;
  }

  // ---- calling it off

  /**
   * Full refund until the string work starts. A card refund commits with the cancellation; an online one leaves the
   * order in `cancelling` until the money is sent, and asking again finishes it (no job sends money).
   */
  async cancel(by: Canceller, id: string, input: { reason?: string; waive?: boolean }): Promise<void> {
    requireUuid(id);
    const before = await this.pool.query<JobRow>(`SELECT * FROM mod_stringing.job WHERE id = $1`, [id]);
    const seen = before.rows[0];
    if (!seen || !owns(by, seen)) throw new ApiException(404, 'NOT_FOUND');
    if (by.type === 'staff' && input.waive) assertNotOwnMoney(by.actor, seen);
    // Outside the row lock: commerce calls back into `release`, which needs the row.
    if (seen.status === 'awaiting_payment') {
      for (const orderId of await this.liveOrderIds(this.pool, seen)) await this.dropUnpaidOrder(seen.buyer_user_id, orderId);
    }

    const plan = await withTransaction(this.pool, async (client) => {
      const job = await this.lock(client, id);
      if (job.status === 'cancelled') return null;
      if (job.status === 'cancelling') return job;
      if (job.status === 'awaiting_payment') {
        // An order that cannot be seen yet may still commit: only a cancelled one is safe to walk away from.
        const unseen = job.order_id !== null && (await this.commerceStatus(client, job.order_id)) !== 'cancelled';
        if (unseen || (await this.liveOrderIds(client, job)).length > 0) {
          throw new ApiException(409, 'STRINGING_PAYMENT_IN_PROGRESS');
        }
        await this.markCancelled(client, job, input.reason ?? null);
        return null;
      }
      if (!cancellable(job.status)) throw new ApiException(409, 'STRINGING_STATE_INVALID');
      const terms = cancelTerms({
        actor: by.type,
        workStarted: job.work_started_at !== null,
        waive: input.waive === true,
        owedFen: job.total_fen - job.refunded_fen,
      });
      if (!terms.allowed) throw new ApiException(409, 'STRINGING_WORK_STARTED');
      // Money back for work already done is the same decision as a complaint refund.
      if (by.type === 'staff' && input.waive && job.work_started_at && !MANAGEMENT.has(by.actor.role)) {
        throw new ApiException(403, 'FORBIDDEN');
      }
      let refundFen = terms.refundFen;
      if (refundFen > 0 && job.pay_method === 'member_card') {
        await this.storedValue().refundAll(client, cardRef(job));
      } else if (refundFen > 0) {
        // What an admin already refunded on the commerce order is not sent twice.
        refundFen = Math.min(refundFen, await this.lineRemainingFen(client, job));
      }
      await this.record(client, by, 'stringing.order_cancel_requested', job.id, {
        refundFen,
        waived: input.waive === true,
        reason: input.reason ?? null,
      });
      if (refundFen > 0 && job.pay_method === 'online') {
        const updated = await client.query<JobRow>(
          `UPDATE mod_stringing.job SET status = 'cancelling', pickup_code = NULL, cancel_reason = $2, cancel_refund_fen = $3,
             refunded_fen = refunded_fen + $3, updated_at = now() WHERE id = $1 RETURNING *`,
          [id, input.reason ?? null, refundFen],
        );
        return updated.rows[0] as JobRow;
      }
      await client.query(`UPDATE mod_stringing.job SET refunded_fen = refunded_fen + $2, cancel_refund_fen = $2 WHERE id = $1`, [
        id,
        refundFen,
      ]);
      await this.markCancelled(client, job, input.reason ?? null);
      await this.publish(client, 'stringing.order_cancelled', job, { refundFen });
      return null;
    });
    if (!plan) return;
    await this.finishCancel(actorId(by), plan);
  }

  private async finishCancel(actor: string, plan: JobRow): Promise<void> {
    await this.sendCancelRefund(actor, plan);
    await withTransaction(this.pool, async (client) => {
      const job = await this.lock(client, plan.id);
      if (job.status !== 'cancelling') return;
      await this.markCancelled(client, job, null);
      await this.publish(client, 'stringing.order_cancelled', job, { refundFen: job.cancel_refund_fen });
    });
  }

  // ---- the counter

  async queue(
    actor: TenantContext,
    query: { locationId?: string; status?: string; overdue?: string; cursor?: string; limit?: string },
  ): Promise<{ items: OrderView[]; nextCursor: string | null }> {
    if (query.locationId) requireUuid(query.locationId);
    const status = query.status || null;
    if (status && !(STATUSES as readonly string[]).includes(status)) throw new ApiException(400, 'VALIDATION_FAILED');
    if (query.overdue && query.overdue !== 'drop_off' && query.overdue !== 'collection') {
      throw new ApiException(400, 'VALIDATION_FAILED');
    }
    const where = [
      '($1::uuid IS NULL OR location_id = $1)',
      // Without a status: the work in hand. Unpaid and finished orders are asked for by name.
      `CASE WHEN $2::text IS NULL THEN status IN ('paid', 'received', 'stringing', 'ready', 'cancelling') ELSE status = $2 END`,
      query.overdue === 'drop_off' ? `status = 'paid' AND drop_off_by < now()` : 'true',
      query.overdue === 'collection' ? `status = 'ready' AND collect_by < now()` : 'true',
    ].join(' AND ');
    return asVenue(this.pool, actor.tenantId, (client) =>
      this.page(client, where, [query.locationId ?? null, status], query, false),
    );
  }

  async staffOrder(actor: TenantContext, id: string): Promise<OrderView> {
    requireUuid(id);
    const rows = await asVenue(this.pool, actor.tenantId, async (client) => {
      return (await client.query<JobRow>(`SELECT * FROM mod_stringing.job WHERE id = $1`, [id])).rows;
    });
    const [view] = await this.present(rows, false);
    if (!view) throw new ApiException(404, 'NOT_FOUND');
    return view;
  }

  receive(actor: TenantContext, id: string): Promise<OrderView> {
    return this.advance(actor, id, ['paid'], 'received', async (client, job, now) => {
      await client.query(`UPDATE mod_stringing.job SET received_at = $2, due_at = $3 WHERE id = $1`, [
        job.id,
        now,
        addHours(now, job.turnaround_hours),
      ]);
      await this.publish(client, 'stringing.order_received', job);
    });
  }

  start(actor: TenantContext, id: string): Promise<OrderView> {
    return this.advance(actor, id, ['received'], 'stringing', async (client, job, now) => {
      await client.query(`UPDATE mod_stringing.job SET work_started_at = COALESCE(work_started_at, $2) WHERE id = $1`, [job.id, now]);
    });
  }

  ready(actor: TenantContext, id: string): Promise<OrderView> {
    return this.advance(actor, id, ['stringing'], 'ready', async (client, job, now) => {
      await client.query(`UPDATE mod_stringing.job SET ready_at = $2, collect_by = $3, pickup_code = $4 WHERE id = $1`, [
        job.id,
        now,
        addDays(now, job.collect_days),
        newPickupCode(),
      ]);
      await this.publish(client, 'stringing.order_ready', job);
    });
  }

  async collect(actor: TenantContext, id: string, pickupCode: string): Promise<OrderView> {
    // Only after the order is known to be this merchant's, so nobody else can use up its attempts.
    await this.staffOrder(actor, id);
    await this.limits.hit(`stringing:collect:${id}`, COLLECT_ATTEMPTS, COLLECT_WINDOW_MS, 'RATE_LIMITED');
    return this.advance(actor, id, ['ready', 'abandoned'], 'collected', async (client, job, now) => {
      if (!job.pickup_code || !safeEqualText(job.pickup_code, pickupCode.trim().toUpperCase())) {
        throw new ApiException(422, 'PICKUP_CODE_INVALID');
      }
      await client.query(`UPDATE mod_stringing.job SET collected_at = $2, pickup_code = NULL WHERE id = $1`, [job.id, now]);
      await this.publish(client, 'stringing.order_collected', job);
    });
  }

  /** Closes an uncollected order once the collection period has passed. Nothing is refunded and the code still works. */
  abandon(actor: TenantContext, id: string): Promise<OrderView> {
    return this.advance(actor, id, ['ready'], 'abandoned', async (_client, job, now) => {
      if (!job.collect_by || job.collect_by > now) throw new ApiException(409, 'STRINGING_NOT_OVERDUE');
    });
  }

  /**
   * A complaint about finished work: redo it, give money back, or turn it down. The refund is reserved on the order
   * first, so complaints can never add up to more than was paid; a failed online refund is finished by repeating the
   * request with the same key.
   */
  async complain(actor: TenantContext, id: string, header: string | undefined, input: ComplaintInput): Promise<OrderView> {
    requireUuid(id);
    const key = requireKey(header);
    const hash = createHash('sha256').update(canonicalJson(input)).digest('hex');
    if (input.resolution === 'refund' && !MANAGEMENT.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    const complaint = await withTransaction(this.pool, async (client) => {
      const job = await this.lock(client, id, actor.tenantId);
      const prior = await client.query<ComplaintRow>(
        `SELECT id, request_hash, refund_fen, refund_status, $2 = ANY(retry_keys) AS resumed FROM mod_stringing.complaint
         WHERE job_id = $1 AND (idempotency_key = $2 OR $2 = ANY(retry_keys))`,
        [id, key],
      );
      const refundFen = input.refundFen ?? 0;
      const known = prior.rows[0];
      if (known) {
        if (known.resumed) {
          if (refundFen !== known.refund_fen) throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
          return known;
        }
        if (known.request_hash !== hash) throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
        return known;
      }
      if (input.resolution === 'refund') {
        const unsent = await this.resumePending(client, id, key, refundFen);
        if (unsent) return unsent;
      }
      if (job.status !== 'ready' && job.status !== 'collected' && job.status !== 'abandoned') {
        throw new ApiException(409, 'STRINGING_STATE_INVALID');
      }
      let refundStatus: ComplaintRow['refund_status'] = 'none';
      if (input.resolution === 'refund') {
        assertNotOwnMoney(actor, job);
        if (refundFen > job.total_fen - job.refunded_fen) throw new ApiException(409, 'REFUND_AMOUNT_EXCEEDS_REMAINING');
        await client.query(`UPDATE mod_stringing.job SET refunded_fen = refunded_fen + $2, updated_at = now() WHERE id = $1`, [
          id,
          refundFen,
        ]);
        if (job.pay_method === 'member_card') {
          await this.storedValue().settle(client, cardRef(job), -refundFen);
          refundStatus = 'done';
          await this.publish(client, 'stringing.refunded', job, { refundFen });
        } else {
          refundStatus = 'pending';
        }
      }
      if (input.resolution === 'redo') {
        await client.query(
          `UPDATE mod_stringing.job SET status = 'received', redo_count = redo_count + 1, pickup_code = NULL, ready_at = NULL,
             collect_by = NULL, collected_at = NULL, collection_reminded_at = NULL, due_at = $2, updated_at = now()
           WHERE id = $1`,
          [id, addHours(this.clock(), job.turnaround_hours)],
        );
        await this.publish(client, 'stringing.redo_opened', job);
      }
      const row: ComplaintRow = { id: randomUUID(), request_hash: hash, refund_fen: refundFen, refund_status: refundStatus };
      await client.query(
        `INSERT INTO mod_stringing.complaint
          (id, tenant_id, job_id, resolution, reason, refund_fen, refund_status, created_by_user_id, idempotency_key, request_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [row.id, actor.tenantId, id, input.resolution, input.reason, refundFen, refundStatus, actor.userId, key, hash],
      );
      await this.record(client, { type: 'staff', actor }, `stringing.complaint_${input.resolution}`, id, { refundFen });
      return row;
    });
    if (complaint.refund_status === 'failed') throw new ApiException(409, 'ORDER_NOT_REFUNDABLE');
    if (complaint.refund_status === 'pending') await this.finishComplaintRefund(actor.userId, id, complaint);
    return this.staffOrder(actor, id);
  }

  // ---- platform

  async platformOrders(query: { tenantId?: string; status?: string; cursor?: string; limit?: string }) {
    if (query.tenantId) requireUuid(query.tenantId);
    const status = query.status || null;
    if (status && !(STATUSES as readonly string[]).includes(status)) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.page(this.pool, '($1::uuid IS NULL OR tenant_id = $1) AND ($2::text IS NULL OR status = $2)', [query.tenantId ?? null, status], query, false);
  }

  async platformOrder(id: string): Promise<OrderView> {
    const found = await this.pool.query<JobRow>(`SELECT * FROM mod_stringing.job WHERE id = $1`, [requireUuid(id)]);
    const [view] = await this.present(found.rows, false);
    if (!view) throw new ApiException(404, 'NOT_FOUND');
    return view;
  }

  // ---- from events and the sweep

  /** The commerce order was paid. Runs in the consumer's transaction. */
  async markPaid(client: PoolClient, orderId: string): Promise<void> {
    const lines = await client.query<{ ref_id: string }>(
      `SELECT ref_id FROM core_commerce.order_line WHERE order_id = $1 AND line_type = $2`,
      [orderId, LINE_TYPE],
    );
    for (const line of lines.rows) {
      const now = this.clock();
      const paid = await client.query<JobRow>(
        `UPDATE mod_stringing.job SET status = 'paid', order_id = $2, paid_at = $3,
           drop_off_by = $3::timestamptz + make_interval(days => drop_off_days), updated_at = $3
         WHERE id = $1 AND status = 'awaiting_payment' RETURNING *`,
        [line.ref_id, orderId, now],
      );
      if (paid.rows[0]) await this.publish(client, 'stringing.order_paid', paid.rows[0]);
    }
  }

  /** The commerce order was refunded in full elsewhere: nothing more may be refunded, and unstarted work stops. */
  async stopForRefund(client: PoolClient, orderId: string): Promise<void> {
    const jobs = await client.query<JobRow>(
      `SELECT * FROM mod_stringing.job WHERE order_id = $1 AND status NOT IN ('cancelling', 'cancelled') FOR UPDATE`,
      [orderId],
    );
    for (const job of jobs.rows) {
      const refundFen = job.total_fen - job.refunded_fen;
      await client.query(`UPDATE mod_stringing.job SET refunded_fen = total_fen, updated_at = now() WHERE id = $1`, [job.id]);
      // `awaiting_payment`: the refund was handled before the payment event.
      if (job.work_started_at || !REFUND_STOPS.has(job.status)) continue;
      await this.markCancelled(client, job, 'refunded');
      await this.publish(client, 'stringing.order_cancelled', job, { refundFen });
    }
  }

  /**
   * Finishes cancels and complaint refunds whose money did not go out. While commerce still holds a refund of the order
   * it is left to retry it.
   */
  async resumeRefunds(): Promise<void> {
    const idle = `NOT EXISTS (SELECT 1 FROM core_commerce.refund AS f WHERE f.order_id = j.order_id AND f.status = 'pending' AND f.created_by <> 'system')`;
    const cancels = await this.pool.query<JobRow>(
      `SELECT j.* FROM mod_stringing.job AS j WHERE j.status = 'cancelling' AND ${idle} ORDER BY j.updated_at LIMIT 100`,
    );
    const complaints = await this.pool.query<ComplaintRow & { job_id: string }>(
      `SELECT c.id, c.job_id, c.request_hash, c.refund_fen, c.refund_status FROM mod_stringing.complaint AS c
         JOIN mod_stringing.job AS j ON j.id = c.job_id
       WHERE c.refund_status = 'pending' AND ${idle} LIMIT 100`,
    );
    const work = [
      ...cancels.rows.map((job) => () => this.finishCancel('commerce-retry', job)),
      ...complaints.rows.map((row) => () => this.finishComplaintRefund('commerce-retry', row.job_id, row)),
    ];
    for (const run of work) {
      // One stuck order must not hold up the rest; the next run tries it again.
      await run().catch(() => process.stderr.write('stringing refund not resumed\n'));
    }
  }

  /** A platform admin gave part of the line back: the order must not offer that money again. */
  async noteAdminRefund(client: PoolClient, jobId: string, refundFen: number): Promise<void> {
    await client.query(`UPDATE mod_stringing.job SET refunded_fen = LEAST(total_fen, refunded_fen + $2), updated_at = now() WHERE id = $1`, [
      jobId,
      refundFen,
    ]);
  }

  /** Never sends money: it closes unpaid orders and reminds about rackets that did not arrive or were not collected. */
  async sweep(now = this.clock()): Promise<void> {
    await this.pool.query(
      `UPDATE mod_stringing.job AS j SET order_id = NULL
       WHERE j.status = 'awaiting_payment' AND j.order_id IS NOT NULL AND j.updated_at <= $1
         AND NOT EXISTS (SELECT 1 FROM core_commerce."order" AS o WHERE o.id = j.order_id AND o.status <> 'cancelled')`,
      [new Date(now.getTime() - STALE_HOLD_MS)],
    );
    await this.pool.query(
      `UPDATE mod_stringing.job SET status = 'cancelled', cancel_reason = 'payment_timeout', cancelled_at = $1, updated_at = $1
       WHERE status = 'awaiting_payment' AND order_id IS NULL AND created_at <= $2
         AND NOT EXISTS (SELECT 1 FROM core_commerce."order" AS o JOIN core_commerce.order_line AS l ON l.order_id = o.id
           WHERE o.buyer_user_id = job.buyer_user_id AND o.status = 'pending_payment' AND l.line_type = '${LINE_TYPE}' AND l.ref_id = job.id::text)`,
      [now, new Date(now.getTime() - DRAFT_TTL_MS)],
    );
    await withTransaction(this.pool, async (client) => {
      const late = await client.query<JobRow>(
        `UPDATE mod_stringing.job SET drop_off_reminded_at = $1
         WHERE status = 'paid' AND drop_off_by <= $1 AND drop_off_reminded_at IS NULL RETURNING *`,
        [now],
      );
      for (const job of late.rows) await this.publish(client, 'stringing.drop_off_overdue', job);
      const left = await client.query<JobRow>(
        `UPDATE mod_stringing.job SET collection_reminded_at = $1
         WHERE status = 'ready' AND collect_by <= $1 AND collection_reminded_at IS NULL RETURNING *`,
        [now],
      );
      for (const job of left.rows) await this.publish(client, 'stringing.collection_overdue', job);
    });
  }

  /** The free text goes; what was bought, and the money, stay. */
  async forgetAccount(client: PoolClient, userId: string): Promise<void> {
    await client.query(`UPDATE mod_stringing.job SET racket_description = '', note = NULL, member_id = NULL,
         cancel_reason = NULL WHERE buyer_user_id = $1`, [
      userId,
    ]);
  }

  async exportForUser(userId: string): Promise<Record<string, unknown>> {
    const rows = await this.pool.query<JobRow>(`SELECT * FROM mod_stringing.job WHERE buyer_user_id = $1 ORDER BY created_at, id`, [
      userId,
    ]);
    return { orders: await this.present(rows.rows, false) };
  }

  // ---- internals

  private async advance(
    actor: TenantContext,
    id: string,
    from: readonly Status[],
    to: Status,
    work: (client: PoolClient, job: JobRow, now: Date) => Promise<void>,
  ): Promise<OrderView> {
    requireUuid(id);
    await withTransaction(this.pool, async (client) => {
      const job = await this.lock(client, id, actor.tenantId);
      // Repeating a step that already happened is not an error.
      if (job.status === to) return;
      if (!from.includes(job.status)) throw new ApiException(409, 'STRINGING_STATE_INVALID');
      const now = this.clock();
      await work(client, job, now);
      await client.query(`UPDATE mod_stringing.job SET status = $2, updated_at = $3 WHERE id = $1`, [id, to, now]);
      await this.record(client, { type: 'staff', actor }, `stringing.order_${to}`, id, {});
    });
    return this.staffOrder(actor, id);
  }

  private async finishComplaintRefund(actor: string, id: string, complaint: ComplaintRow): Promise<void> {
    const found = await this.pool.query<JobRow>(`SELECT * FROM mod_stringing.job WHERE id = $1`, [id]);
    const job = found.rows[0] as JobRow;
    let onItsWay = false;
    try {
      onItsWay = await this.sendRefund(actor, job, complaint.refund_fen, `stringing:complaint:${complaint.id}`, 'stringing_complaint');
    } catch (error) {
      // Refused before any money moved: give the reservation back. Anything else stays pending for a retry.
      if (await this.refused(error, `stringing:complaint:${complaint.id}`)) {
        await this.settleComplaint(id, complaint, 'failed');
      }
      throw error;
    }
    // Stays pending until the money has gone: the follow-up settles it then.
    if (!onItsWay) await this.settleComplaint(id, complaint, 'done');
  }

  private async settleComplaint(id: string, complaint: ComplaintRow, outcome: 'done' | 'failed'): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      const job = await this.lock(client, id);
      const changed = await client.query(
        `UPDATE mod_stringing.complaint SET refund_status = $2 WHERE id = $1 AND refund_status = 'pending'`,
        [complaint.id, outcome],
      );
      if (changed.rowCount === 0) return;
      if (outcome === 'done') {
        await this.publish(client, 'stringing.refunded', job, { refundFen: complaint.refund_fen });
        return;
      }
      await client.query(`UPDATE mod_stringing.job SET refunded_fen = GREATEST(refunded_fen - $2, 0) WHERE id = $1`, [
        id,
        complaint.refund_fen,
      ]);
    });
  }

  /**
   * If commerce refuses because an admin refunded the line meanwhile, ask for what is left next time; with nothing
   * left the cancellation is complete.
   */
  private async sendCancelRefund(actor: string, job: JobRow): Promise<void> {
    const requestKey = `stringing:cancel:${job.id}`;
    try {
      await this.sendRefund(actor, job, job.cancel_refund_fen, requestKey, 'stringing_cancel');
    } catch (error) {
      if (!(await this.refused(error, requestKey))) throw error;
      const remaining = await this.lineRemainingFen(this.pool, job);
      if (remaining === 0) return;
      if (remaining < job.cancel_refund_fen) {
        await this.pool.query(`UPDATE mod_stringing.job SET cancel_refund_fen = $2 WHERE id = $1 AND status = 'cancelling'`, [
          job.id,
          remaining,
        ]);
      }
      throw error;
    }
  }

  /** True when commerce turned the refund down and holds nothing for this request. */
  private async refused(error: unknown, requestKey: string): Promise<boolean> {
    if (!(error instanceof ApiException) || !NO_MONEY_MOVED.has(error.code)) return false;
    const reserved = await this.pool.query(`SELECT 1 FROM core_commerce.refund WHERE request_key = $1`, [requestKey]);
    return reserved.rowCount === 0;
  }

  /** True when the provider has accepted the refund and the money is still on its way. */
  private async sendRefund(actor: string, job: JobRow, amountFen: number, requestKey: string, reasonCode: string): Promise<boolean> {
    if (!job.order_id) throw new ApiException(409, 'ORDER_NOT_REFUNDABLE');
    return isOnItsWay(
      this.commerce.refund(
        actor,
        job.order_id,
        { amountFen, reasonCode, reasonText: 'stringing order' },
        { requestKey, line: { type: LINE_TYPE, refId: job.id } },
      ),
    );
  }

  private async dropUnpaidOrder(userId: string, orderId: string): Promise<void> {
    try {
      await this.commerce.cancelOrder(userId, orderId);
    } catch (error) {
      // Already cancelled is fine; a paid or still uncommitted one is caught under the row lock.
      if (!(error instanceof ApiException)) throw error;
    }
  }

  private async commerceStatus(client: PoolClient, orderId: string): Promise<string | null> {
    const found = await client.query<{ status: string }>(`SELECT status FROM core_commerce."order" WHERE id = $1`, [orderId]);
    return found.rows[0]?.status ?? null;
  }

  /** Commerce orders that could still take money for this job, held or not. */
  private async liveOrderIds(client: Pool | PoolClient, job: JobRow): Promise<string[]> {
    const found = await client.query<{ id: string }>(
      `SELECT o.id FROM core_commerce."order" AS o JOIN core_commerce.order_line AS l ON l.order_id = o.id
       WHERE o.buyer_user_id = $1 AND o.status = 'pending_payment' AND l.line_type = $2 AND l.ref_id = $3`,
      [job.buyer_user_id, LINE_TYPE, job.id],
    );
    return found.rows.map((row) => row.id);
  }

  /**
   * An online complaint refund that was never sent is finished before another is started, even when the retry carries a
   * new key: otherwise a reload after a provider failure would refund twice. The caller holds the job lock.
   */
  private async resumePending(client: PoolClient, id: string, key: string, refundFen: number): Promise<ComplaintRow | null> {
    const found = await client.query<ComplaintRow>(
      `SELECT id, request_hash, refund_fen, refund_status FROM mod_stringing.complaint
       WHERE job_id = $1 AND refund_status = 'pending'`,
      [id],
    );
    const pending = found.rows[0];
    if (!pending) return null;
    if (pending.refund_fen !== refundFen) throw new ApiException(409, 'REFUND_IN_PROGRESS', String(pending.refund_fen));
    await client.query(`UPDATE mod_stringing.complaint SET retry_keys = array_append(retry_keys, $2::uuid) WHERE id = $1`, [
      pending.id,
      key,
    ]);
    return pending;
  }

  private async lineRemainingFen(client: Pool | PoolClient, job: JobRow): Promise<number> {
    const found = await client.query<{ remaining: number }>(
      `SELECT COALESCE(sum(amount_fen - refunded_fen), 0)::int AS remaining FROM core_commerce.order_line
       WHERE order_id = $1 AND line_type = $2 AND ref_id = $3`,
      [job.order_id, LINE_TYPE, job.id],
    );
    return found.rows[0]?.remaining ?? 0;
  }

  private async markCancelled(client: PoolClient, job: JobRow, reason: string | null): Promise<void> {
    await client.query(
      `UPDATE mod_stringing.job SET status = 'cancelled', pickup_code = NULL, cancel_reason = COALESCE(cancel_reason, $2),
         cancelled_at = $3, updated_at = $3 WHERE id = $1`,
      [job.id, reason, this.clock()],
    );
  }

  private async lock(client: PoolClient, id: string, tenantId?: string): Promise<JobRow> {
    const found = await client.query<JobRow>(
      `SELECT * FROM mod_stringing.job WHERE id = $1 AND ($2::uuid IS NULL OR tenant_id = $2) FOR UPDATE`,
      [id, tenantId ?? null],
    );
    const job = found.rows[0];
    if (!job) throw new ApiException(404, 'NOT_FOUND');
    return job;
  }

  private async replay(userId: string, key: string, hash: string): Promise<OrderView | null> {
    const found = await this.pool.query<JobRow>(`SELECT * FROM mod_stringing.job WHERE buyer_user_id = $1 AND idempotency_key = $2`, [
      userId,
      key,
    ]);
    const job = found.rows[0];
    if (!job) return null;
    if (job.request_hash !== hash) throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
    return this.mine(userId, job.id);
  }

  /** The same rule as the shop: an account whose own profile is under 18 cannot order. A guardian orders for a child. */
  private async assertAdult(userId: string): Promise<void> {
    const rows = await this.pool.query<{ dob: string }>(
      `SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS dob FROM core_profiles.members WHERE account_id = $1`,
      [userId],
    );
    if (rows.rows.some((row) => ageYears(row.dob) < ADULT_AGE)) throw new ApiException(403, 'MINOR_CANNOT_ORDER');
  }

  private async assertHousehold(userId: string, memberId: string): Promise<void> {
    const found = await this.pool.query(
      `SELECT 1 FROM core_profiles.members AS m JOIN core_profiles.households AS h ON h.id = m.household_id
       WHERE m.id = $1 AND (m.account_id = $2 OR h.primary_guardian_account_id = $2)`,
      [memberId, userId],
    );
    if (found.rowCount === 0) throw new ApiException(404, 'MEMBER_NOT_FOUND');
  }

  private storedValue() {
    const card = this.extensions.storedValue();
    if (!card) throw new ApiException(422, 'PAY_METHOD_UNAVAILABLE');
    return card;
  }

  private async page(
    db: Pool | PoolClient,
    where: string,
    params: unknown[],
    query: { cursor?: string; limit?: string },
    forBuyer: boolean,
  ): Promise<{ items: OrderView[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(Number.parseInt(query.limit ?? '', 10) || 20, 1), 100);
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');
    const n = params.length;
    const found = await db.query<JobRow>(
      `SELECT * FROM mod_stringing.job
       WHERE ${where}
         AND ($${n + 1}::timestamptz IS NULL OR (date_trunc('milliseconds', created_at), id) < ($${n + 1}::timestamptz, $${n + 2}::uuid))
       ORDER BY date_trunc('milliseconds', created_at) DESC, id DESC LIMIT $${n + 3}`,
      [...params, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
    );
    const rows = found.rows.slice(0, limit);
    const last = rows.at(-1);
    return {
      items: await this.present(rows, forBuyer),
      nextCursor: found.rows.length > limit && last ? encodeCursor(new Date(last.created_at), last.id) : null,
    };
  }

  private async present(rows: readonly JobRow[], forBuyer: boolean): Promise<OrderView[]> {
    const names = await locationNames(this.pool, rows.map((row) => row.location_id));
    const now = this.clock();
    const iso = (value: Date | null) => value?.toISOString() ?? null;
    const unsent = await this.pool.query<{ job_id: string; fen: number }>(
      `SELECT job_id, sum(refund_fen)::int AS fen FROM mod_stringing.complaint
       WHERE refund_status = 'pending' AND job_id = ANY($1::uuid[]) GROUP BY job_id`,
      [rows.map((row) => row.id)],
    );
    // Reserved on the order but not with the member yet: never shown as refunded.
    const pending = new Map(unsent.rows.map((row) => [row.job_id, row.fen]));
    for (const row of rows) {
      if (row.status === 'cancelling') pending.set(row.id, (pending.get(row.id) ?? 0) + row.cancel_refund_fen);
    }
    return rows.map((row) => ({
      id: row.id,
      tenantId: row.tenant_id,
      locationId: row.location_id,
      locationName: names.get(row.location_id) ?? '',
      status: row.status,
      memberId: row.member_id,
      racketDescription: row.racket_description,
      stringName: row.string_name,
      tensionLbs: Number(row.tension_lbs),
      note: row.note,
      stringFeeFen: row.string_fee_fen,
      labourFeeFen: row.labour_fee_fen,
      totalFen: row.total_fen,
      refundedFen: row.refunded_fen - (pending.get(row.id) ?? 0),
      refundPendingFen: pending.get(row.id) ?? 0,
      payMethod: row.pay_method,
      orderId: row.order_id,
      pickupCode: forBuyer && (row.status === 'ready' || row.status === 'abandoned') ? row.pickup_code : null,
      redoCount: row.redo_count,
      workStarted: row.work_started_at !== null,
      dropOffOverdue: row.status === 'paid' && row.drop_off_by !== null && row.drop_off_by <= now,
      collectionOverdue: row.status === 'ready' && row.collect_by !== null && row.collect_by <= now,
      dropOffBy: iso(row.drop_off_by),
      dueAt: iso(row.due_at),
      collectBy: iso(row.collect_by),
      paidAt: iso(row.paid_at),
      receivedAt: iso(row.received_at),
      readyAt: iso(row.ready_at),
      collectedAt: iso(row.collected_at),
      cancelledAt: iso(row.cancelled_at),
      createdAt: row.created_at.toISOString(),
    }));
  }

  private publish(client: PoolClient, name: string, job: JobRow, extra: { refundFen?: number } = {}): Promise<unknown> {
    return this.events.publish(
      name,
      {
        stringingOrderId: job.id,
        tenantId: job.tenant_id,
        locationId: job.location_id,
        buyerUserId: job.buyer_user_id,
        occurredAt: this.clock().toISOString(),
        ...extra,
      },
      client,
    );
  }

  private record(client: PoolClient, by: Canceller, action: string, targetId: string, metadata: Record<string, unknown>): Promise<unknown> {
    return this.audit.append({
      actorType: by.type === 'member' ? 'user' : by.type === 'staff' ? 'staff' : 'admin',
      actorId: actorId(by),
      action,
      targetType: REF_TYPE,
      targetId,
      metadata: by.type === 'staff' ? { tenantId: by.actor.tenantId, ...metadata } : metadata,
      client,
    });
  }
}

const NO_MONEY_MOVED = new Set(['REFUND_AMOUNT_EXCEEDS_REMAINING', 'ORDER_NOT_REFUNDABLE']);

function cardRef(job: JobRow): StoredValueRef {
  return { tenantId: job.tenant_id, userId: job.buyer_user_id, refType: REF_TYPE, refId: job.id };
}

function actorId(by: Canceller): string {
  return by.type === 'staff' ? by.actor.userId : by.userId;
}

function owns(by: Canceller, job: JobRow): boolean {
  if (by.type === 'member') return job.buyer_user_id === by.userId;
  if (by.type === 'staff') return job.tenant_id === by.actor.tenantId;
  return true;
}

/** Staff below owner cannot refund their own order, as with their own member card. */
function assertNotOwnMoney(actor: TenantContext, job: JobRow): void {
  if (actor.userId === job.buyer_user_id && actor.role !== 'owner') throw new ApiException(403, 'FORBIDDEN');
}
