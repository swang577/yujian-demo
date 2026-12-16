import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../config/env';
import { ENV, PG_POOL } from '../config/tokens';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import { EventBus } from '../kernel/events/event-bus';
import { ExtensionRegistry, type CheckoutLineProvider, type CheckoutPricedLine, type DisplayStatus } from '../kernel/extension-points';
import { FeatureFlagsService } from '../kernel/flags/feature-flags.service';
import { ApiException } from '../kernel/http/api.exception';
import { currentIp } from '../kernel/http/request-context';
import { RateLimiter } from '../kernel/http/rate-limiter';
import { bullConnection } from '../kernel/redis';
import { hmacSha256Hex, sha256Hex } from '../kernel/security/hash';
import { normalizeAdminPhone } from '../admin/admin.phone';
import { maskPhone } from '../identity/phone';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import { NotImplementedError } from '../../ports/not-implemented.error';
import { NotificationRejected, type PaymentNotification, type PaymentProvider } from '../../ports/payment-provider';
import { FIELD_ENCRYPTION, PAYMENT_PROVIDER } from '../../ports/tokens';
import type { AuthenticatedUser } from '../kernel/auth/decorators';
import { FixtureCatalog, FixtureCheckoutLineProvider, seedLocalFixtureLine, type FixtureLineSeed } from './fixture-line.provider';
import type { CreateOrderBody, OrderView, PaymentView } from './commerce.schema';
import {
  IDEMPOTENCY_TTL_MS,
  MAX_PAYMENT_WINDOW_SECONDS,
  ORDER_STATUSES,
  PLATFORM_MERCHANT_ID,
  type OrderStatus,
  type StatementEntry,
  allocateRefund,
  decodeCursor,
  encodeCursor,
  mockSignatureMatches,
  orderDisplayStatus,
  orderTotals,
  paymentWindowSeconds,
  paymentsLiveDenied,
  publicRefundError,
  reconciliationDiff,
  shanghaiDate,
  statementForDay,
} from './commerce.policy';
import { RefundOnItsWay } from './commerce.refund-state';
import { keepScheduled } from '../kernel/jobs/keep-scheduled';

const QUEUE = 'commerce-maintenance';
/** A refund still pending after this long needs someone to look at it. */
const STALE_REFUND_MS = 10 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

interface OrderRow {
  id: string;
  order_no: string;
  buyer_user_id: string | null;
  status: OrderStatus;
  display_status_key: string;
  subtotal_fen: number;
  discount_fen: number;
  total_fen: number;
  payable_fen: number;
  currency: 'CNY';
  payee_type: 'platform';
  expires_at: Date;
  paid_at: Date | null;
  fulfilled_at: Date | null;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  created_at: Date;
}


interface LineRow {
  id: string;
  order_id: string;
  line_type: string;
  ref_type: string | null;
  ref_id: string | null;
  member_id: string | null;
  title: string;
  subtitle: string;
  display_status_key: string;
  auto_fulfill: boolean;
  quantity: number;
  unit_price_fen: number;
  line_total_fen: number;
  amount_fen: number;
  refunded_fen: number;
  /** The part of `refunded_fen` that is only reserved: the money has not gone back yet. */
  refund_pending_fen?: number;
  metadata: Record<string, unknown>;
  snapshot: { position?: number; displayStatus?: DisplayStatus };
}

interface HeldLine {
  provider: CheckoutLineProvider;
  refId: string;
  orderId: string;
}

export interface RefundOptions {
  /** One refund per key, for good: a repeat resumes or returns it. A different order or amount is refused. */
  requestKey?: string;
  /** Allocate only to the lines of one checkout reference, never to a neighbour in a mixed order. */
  line?: { type: string; refId: string };
  /** A platform admin's own refund: it must say which line unless there is no doubt. */
  admin?: boolean;
  lineId?: string;
}

export interface RefundResult {
  refundId: string;
  orderId: string;
  amountFen: number;
  status: OrderStatus;
  partial: boolean;
  /** True when the key had already completed and nothing was sent. */
  replayed?: boolean;
}

/** After this long a refund the provider accepted but never completed needs a person. */
const ACCEPTED_ALERT_DAYS = 3;

interface ReservedRefund {
  refundId: string;
  outRefundNo: string;
  paymentIntentId: string;
  amountFen: number;
  providerRefundId: string | null;
  done?: boolean;
}

interface RefundRow {
  id: string;
  order_id: string;
  amount_fen: number;
  out_refund_no: string;
  provider_refund_id: string | null;
  status: string;
  allocations?: { lineId: string }[] | null;
}

/** Admin request keys are `admin:{userId}:{Idempotency-Key}`. */
function adminRequester(requestKey: string | undefined): string | null {
  return requestKey?.startsWith('admin:') ? (requestKey.split(':')[1] ?? null) : null;
}

interface PreparedLine {
  id: string;
  type: string;
  clientRefId: string | null;
  provider: CheckoutLineProvider;
  priced: CheckoutPricedLine;
  quantity: number;
  holdTtlSeconds: number;
  lineTotalFen: number;
}

/** Delay before the next automatic attempt, by how many have failed. The last one repeats for ever. */
const RETRY_DELAYS_MS = [1, 5, 15, 60, 180, 360, 720, 1440].map((minutes) => minutes * 60 * 1000);
/** A refund that has failed this many times is brought to someone's attention. */
export const REFUND_ALERT_ATTEMPTS = 5;
const MAINTENANCE_INTERVAL_MS = 60_000;
/** How long an unconfirmed payment is still asked about. */
const RECOVERY_WINDOW_MS = 48 * 60 * 60 * 1000;

interface PendingRefundRow {
  id: string;
  order_id: string;
  amount_fen: number;
  out_refund_no: string;
  provider_refund_id: string | null;
  created_by: string;
}

export interface AdminRefundItem {
  id: string;
  orderId: string;
  orderNo: string;
  amountFen: number;
  status: 'pending' | 'succeeded' | 'failed';
  source: 'admin' | 'module' | 'system';
  reasonCode: string;
  lineTypes: string[];
  attempts: number;
  alerted: boolean;
  lastError: string | null;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
  /** The provider has accepted it and the money is on its way. */
  processing: boolean;
}

const webhookSchemaKeys = ['provider', 'outTradeNo', 'amountFen', 'description', 'prepayId', 'status'] as const;

@Injectable()
export class CommerceService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(CommerceService.name);
  private readonly connection: ConnectionOptions;
  private clock: () => Date = () => new Date();
  abandonProviderRefundId = false;
  private queue: Queue | undefined;
  private worker: Worker | undefined;
  private maintenanceTimer: NodeJS.Timeout | undefined;
  private maintaining = false;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
    @Inject(FixtureCatalog) private readonly catalog: FixtureCatalog,
    @Inject(FIELD_ENCRYPTION) private readonly encryption: FieldEncryptionPort,
  ) {
    this.connection = bullConnection(env.REDIS_URL);
  }

  onModuleInit(): void {
    this.extensions.registerCheckoutLine(new FixtureCheckoutLineProvider('fixture', this.catalog));
  }

  async onApplicationBootstrap(): Promise<void> {
    seedLocalFixtureLine(this.env.APP_ENV, this.catalog);
    if (this.env.APP_ENV === 'test') return;
    this.queue = new Queue(QUEUE, { connection: this.connection });
    this.queue.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    await keepScheduled(this.queue, 'commerce-expire', { pattern: '* * * * *' }, { name: 'expire', data: {} });
    await keepScheduled(this.queue, 'commerce-reconcile', { pattern: '20 2 * * *' }, { name: 'reconcile', data: {} });
    this.worker = new Worker(
      QUEUE,
      async (job) => {
        if (job.name === 'expire') {
          await this.expireDue();
          await this.warnStaleRefunds();
        }
        if (job.name === 'reconcile') await this.reconcileNightly();
      },
      { connection: this.connection },
    );
    this.worker.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    this.worker.on('failed', (job) => {
      this.logger.error(job?.id ?? 'commerce');
    });
    // Not a queued job: recovering money must not depend on Redis keeping its schedules.
    this.maintenanceTimer = setInterval(() => {
      void this.runMoneyMaintenance().catch(() => this.logger.error('money maintenance failed'));
    }, MAINTENANCE_INTERVAL_MS);
    this.maintenanceTimer.unref();
  }

  /** Lost payment callbacks, then unfinished refunds, then what the modules were waiting on. Safe on any instance. */
  async runMoneyMaintenance(now = this.clock()): Promise<void> {
    if (this.maintaining) return;
    this.maintaining = true;
    try {
      const steps: [string, () => Promise<unknown>][] = [
        ['payment recovery', () => this.recoverPayments(now)],
        ['refund retry', () => this.retryDueRefunds(now)],
        ...this.extensions.refundFollowUps().map((item): [string, () => Promise<unknown>] => [item.id, () => item.run()]),
      ];
      for (const [name, step] of steps) {
        try {
          await step();
        } catch {
          this.logger.error(`${name} failed`);
        }
      }
    } finally {
      this.maintaining = false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.maintenanceTimer) clearInterval(this.maintenanceTimer);
    await this.worker?.close();
    await this.queue?.close();
  }

  setClock(clock: () => Date): void {
    this.clock = clock;
  }

  seedLine(seed: FixtureLineSeed): void {
    this.catalog.put(seed);
    if (!this.extensions.checkoutLine(seed.type)) {
      this.extensions.registerCheckoutLine(new FixtureCheckoutLineProvider(seed.type, this.catalog));
    }
  }

  async createOrder(userId: string, idempotencyKey: string, body: CreateOrderBody): Promise<{ replayed: boolean; order: OrderView }> {
    await this.limits.hit(`order:create:${userId}`, 20, 60 * 60 * 1000, 'RATE_LIMITED');
    if (body.lines.some((line) => this.extensions.checkoutLine(line.type)?.moduleCheckoutOnly)) {
      throw new ApiException(422, 'LINE_PROVIDER_ERROR');
    }
    return this.createAttributedOrder({
      buyerUserId: userId,
      idempotencyScope: userId,
      idempotencyKey,
      body,
      metadata: {},
    });
  }

  async createAttributedOrder(input: {
    buyerUserId: string | null;
    idempotencyScope: string;
    idempotencyKey: string;
    body: CreateOrderBody;
    metadata: Record<string, unknown>;
    withinTransaction?: (client: PoolClient, orderId: string) => Promise<void>;
  }): Promise<{ replayed: boolean; order: OrderView }> {
    const key = requireIdempotencyKey(input.idempotencyKey);
    const storageKey = `order:${input.idempotencyScope}:${key}`;
    const replay = await this.readIdempotency(storageKey);
    if (replay) return { replayed: true, order: replay as OrderView };
    const prepared = await this.priceLines(input.buyerUserId, input.body);
    try {
      return await this.insertOrder(input.buyerUserId, storageKey, input.body, prepared, input.metadata, input.withinTransaction);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const raced = await this.readIdempotency(storageKey);
        if (raced) return { replayed: true, order: raced as OrderView };
      }
      throw error;
    }
  }

  async recordOfflinePayment(input: {
    orderId: string;
    amountFen: number;
    channel: 'cash' | 'venue_pos' | 'external_wechat';
    recordedByMembershipId: string;
    note?: string;
    beforeConfirm?: (client: PoolClient) => Promise<void>;
    events?: { name: string; payload: unknown }[];
  }): Promise<OrderView> {
    if (!UUID_RE.test(input.orderId) || !UUID_RE.test(input.recordedByMembershipId)) throw new ApiException(404, 'NOT_FOUND');
    if (!Number.isInteger(input.amountFen) || input.amountFen < 1) throw new ApiException(400, 'VALIDATION_FAILED');
    const confirmed: HeldLine[] = [];
    const client = await this.pool.connect();
    let committed = false;
    try {
      await client.query('BEGIN');
      const order = await this.lockOrder(client, input.orderId);
      if (!order) throw new ApiException(404, 'NOT_FOUND');
      const expired = new Date(order.expires_at).getTime() <= this.clock().getTime();
      if (order.status !== 'pending_payment' || expired || order.payable_fen !== input.amountFen || order.payable_fen < 1) {
        throw new ApiException(409, 'ORDER_NOT_PAYABLE');
      }
      if (input.beforeConfirm) await input.beforeConfirm(client);
      const lineRows = await this.lockLines(client, order.id);
      for (const line of lineRows) {
        const provider = this.extensions.checkoutLine(line.line_type);
        if (!provider) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
        try {
          await provider.confirm(line.ref_id ?? '', order.id);
        } catch (error) {
          if (error instanceof ApiException) throw error;
          throw new ApiException(422, 'LINE_PROVIDER_ERROR');
        }
        confirmed.push({ provider, refId: line.ref_id ?? '', orderId: order.id });
      }
      const allAuto = lineRows.length > 0 && lineRows.every((line) => line.auto_fulfill);
      const nextStatus: OrderStatus = allAuto ? 'fulfilled' : 'paid';
      const paidAt = this.clock();
      const display = orderDisplayStatus(nextStatus, lineRows[0] ? lineDisplay(lineRows[0]) : undefined);
      await client.query(
        `UPDATE core_commerce."order"
         SET status = $2, display_status_key = $3, paid_at = $4, fulfilled_at = $5, updated_at = $4,
             payment_method = 'offline', offline_channel = $6,
             metadata = metadata || jsonb_build_object(
               'payment_method', 'offline',
               'offline_detail', jsonb_build_object('channel', $6::text, 'recorded_by_membership_id', $7::text)
             )
         WHERE id = $1`,
        [order.id, nextStatus, display.key, paidAt, allAuto ? paidAt : null, input.channel, input.recordedByMembershipId],
      );
      await this.events.publish(
        'order.paid',
        {
          orderId: order.id,
          buyerUserId: order.buyer_user_id,
          paidAt: paidAt.toISOString(),
          provider: 'offline',
          providerTransactionId: `offline:${order.id}`,
          lines: lineRows.map(eventLine),
          occurredAt: paidAt.toISOString(),
        },
        client,
      );
      await this.audit.append({
        actorType: 'staff',
        actorId: input.recordedByMembershipId,
        action: 'frontdesk.offline_payment',
        targetType: 'order',
        targetId: order.id,
        metadata: {
          staff_membership_id: input.recordedByMembershipId,
          order_id: order.id,
          amount_fen: input.amountFen,
          channel: input.channel,
          ...(input.note ? { note: input.note } : {}),
        },
        client,
      });
      for (const event of input.events ?? []) {
        await this.events.publish(event.name, event.payload, client);
      }
      await client.query('COMMIT');
      committed = true;
      return presentOrder(
        {
          ...order,
          status: nextStatus,
          display_status_key: display.key,
          paid_at: paidAt,
          fulfilled_at: allAuto ? paidAt : null,
        },
        lineRows,
      );
    } catch (error) {
      if (!committed) {
        await client.query('ROLLBACK');
        await releaseHeld(confirmed);
      }
      throw error;
    } finally {
      client.release();
    }
  }

  rejectLiveWebhook(): never {
    throw new ApiException(501, 'PAYMENT_PROVIDER_NOT_IMPLEMENTED');
  }

  async getOrder(user: AuthenticatedUser, orderId: string): Promise<OrderView> {
    const row = await this.requireReadable(user, orderId);
    const lines = await this.linesFor([row.id]);
    return presentOrder(row, lines.get(row.id) ?? []);
  }

  async listOrders(
    userId: string,
    query: { status?: string; displayStatusKey?: string; cursor?: string; limit?: string },
  ): Promise<{ items: OrderView[]; nextCursor: string | null }> {
    await this.limits.hit(`order:list:${userId}`, 60, 60_000, 'RATE_LIMITED');
    const limit = query.limit === undefined || query.limit === '' ? 20 : Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ApiException(400, 'VALIDATION_FAILED');
    const status = query.status?.trim() || null;
    if (status && !ORDER_STATUSES.includes(status as OrderStatus)) throw new ApiException(400, 'VALIDATION_FAILED');
    const displayStatusKey = query.displayStatusKey?.trim() || null;
    if (displayStatusKey && displayStatusKey.length > 120) throw new ApiException(400, 'VALIDATION_FAILED');
    const decoded = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !decoded) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await this.pool.query<OrderRow>(
      `SELECT id, order_no, buyer_user_id, status, display_status_key, subtotal_fen, discount_fen, total_fen, payable_fen,
              currency, payee_type, expires_at, paid_at, fulfilled_at, cancelled_at, cancel_reason, created_at
       FROM core_commerce."order" AS buyer_order
       WHERE buyer_user_id = $1
         AND ($2::text IS NULL OR status = $2)
         AND (
           $3::text IS NULL
           OR display_status_key = $3
           OR EXISTS (
             SELECT 1 FROM core_commerce.order_line AS line
             WHERE line.order_id = buyer_order.id AND line.display_status_key = $3
           )
         )
         AND ($4::timestamptz IS NULL OR created_at < $4::timestamptz OR (created_at = $4::timestamptz AND id < $5::uuid))
       ORDER BY created_at DESC, id DESC
       LIMIT $6`,
      [userId, status, displayStatusKey, decoded?.at ?? null, decoded?.id ?? null, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    const lines = await this.linesFor(page.map((row) => row.id));
    const last = page.at(-1);
    return {
      items: page.map((row) => presentOrder(row, lines.get(row.id) ?? [])),
      nextCursor: rows.rows.length > limit && last ? encodeCursor(new Date(last.created_at), last.id) : null,
    };
  }

  /** Platform staff find an order to act on, by its number or the buyer's phone. */
  async findOrdersForAdmin(
    adminId: string,
    query: { orderNo?: string; phone?: string; cursor?: string; limit?: string },
  ): Promise<{ items: (OrderView & { buyerUserId: string | null; buyerPhoneMasked: string | null })[]; nextCursor: string | null }> {
    await this.limits.hit(`admin:order-search:${adminId}`, 60, 60_000, 'RATE_LIMITED');
    const limit = query.limit === undefined || query.limit === '' ? 20 : Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ApiException(400, 'VALIDATION_FAILED');
    const orderNo = query.orderNo?.trim().toUpperCase() || null;
    const phone = query.phone?.trim() || null;
    // Never an unfiltered list of everybody's orders.
    if ((!orderNo && !phone) || (orderNo && orderNo.length > 64)) throw new ApiException(400, 'VALIDATION_FAILED');
    const decoded = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !decoded) throw new ApiException(400, 'VALIDATION_FAILED');
    const phoneHash = phone ? hmacSha256Hex(this.env.PHONE_HASH_SECRET, normalizeAdminPhone(phone)) : null;
    const rows = await this.pool.query<
      OrderRow & { phone_ciphertext: Buffer | null; phone_key_id: string | null; phone_iv: Buffer | null }
    >(
      `SELECT o.id, o.order_no, o.buyer_user_id, o.status, o.display_status_key, o.subtotal_fen, o.discount_fen, o.total_fen,
              o.payable_fen, o.currency, o.payee_type, o.expires_at, o.paid_at, o.fulfilled_at, o.cancelled_at, o.cancel_reason,
              o.created_at, u.phone_ciphertext, u.phone_key_id, u.phone_iv
       FROM core_commerce."order" AS o
       LEFT JOIN core_identity.users AS u ON u.id = o.buyer_user_id
       WHERE ($1::text IS NULL OR upper(o.order_no) = $1)
         AND ($2::char(64) IS NULL OR u.phone_hash = $2)
         AND ($3::timestamptz IS NULL OR o.created_at < $3::timestamptz OR (o.created_at = $3::timestamptz AND o.id < $4::uuid))
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT $5`,
      [orderNo, phoneHash, decoded?.at ?? null, decoded?.id ?? null, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    const lines = await this.linesFor(page.map((row) => row.id));
    const last = page.at(-1);
    return {
      items: page.map((row) => ({
        ...presentOrder(row, lines.get(row.id) ?? []),
        buyerUserId: row.buyer_user_id,
        buyerPhoneMasked:
          row.phone_ciphertext && row.phone_key_id && row.phone_iv
            ? maskPhone(this.encryption.decrypt({ ciphertext: row.phone_ciphertext, keyId: row.phone_key_id, nonce: row.phone_iv }, 'phone'))
            : null,
      })),
      nextCursor: rows.rows.length > limit && last ? encodeCursor(new Date(last.created_at), last.id) : null,
    };
  }

  async cancelOrder(userId: string, orderId: string): Promise<OrderView> {
    const view = await this.cancelPending(orderId, 'user_cancelled', userId);
    if (!view) throw new ApiException(404, 'NOT_FOUND');
    return view;
  }

  async createPayment(
    userId: string,
    orderId: string,
    idempotencyKey: string,
    body: { provider: 'mock' | 'wechatpay' | 'alipay'; clientType: string },
  ): Promise<{ replayed: boolean; payment: PaymentView }> {
    const key = requireIdempotencyKey(idempotencyKey);
    const storageKey = `payment:${userId}:${key}`;
    const replay = await this.readIdempotency(storageKey);
    if (replay) return { replayed: true, payment: replay as PaymentView };
    await this.limits.hit(`payment:create:${userId}`, 30, 60 * 60 * 1000, 'RATE_LIMITED');
    if (!UUID_RE.test(orderId)) throw new ApiException(404, 'NOT_FOUND');
    const live = await this.flags.isEnabled('payments.live');
    if (paymentsLiveDenied({ configured: this.env.PAYMENT_PROVIDER, requested: body.provider, live })) {
      throw new ApiException(403, 'PAYMENTS_LIVE_DISABLED');
    }
    // With a real provider configured the buyer pays that one: never the simulator, never a channel we cannot take.
    if (this.env.PAYMENT_PROVIDER !== 'mock' && body.provider !== this.env.PAYMENT_PROVIDER) {
      throw new ApiException(400, 'PAYMENT_PROVIDER_MISMATCH');
    }
    const reserved = await this.reservePaymentIntent(userId, orderId, storageKey, body.provider);
    if (reserved.replay) return { replayed: true, payment: reserved.payment };
    let charged: { providerRef: string; clientPayload?: Record<string, string> };
    try {
      charged = await this.payments.createPayment({
        orderId: reserved.intentId,
        amountCents: reserved.amountFen,
        subject: reserved.subject,
        payeeMerchantId: PLATFORM_MERCHANT_ID,
        expiresAt: reserved.expiresAt,
      });
    } catch (error) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`DELETE FROM core_commerce.payment_intent WHERE id = $1 AND status = 'requires_action'`, [reserved.intentId]);
        await client.query('COMMIT');
      } catch (cleanup) {
        await client.query('ROLLBACK');
        throw cleanup;
      } finally {
        client.release();
      }
      if (error instanceof ApiException) throw error;
      throw new ApiException(502, 'PAYMENT_PROVIDER_ERROR');
    }
    const payment: PaymentView = {
      paymentIntentId: reserved.intentId,
      provider: body.provider,
      status: 'requires_action',
      clientPayload: {
        prepayId: charged.providerRef,
        mchId: PLATFORM_MERCHANT_ID,
        ...(charged.clientPayload ?? {}),
      },
    };
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE core_commerce.payment_intent SET provider_intent_id = $2, updated_at = $3 WHERE id = $1`,
        [reserved.intentId, charged.providerRef, this.clock()],
      );
      await this.writeIdempotency(client, storageKey, sha256Hex(JSON.stringify(body)), payment);
      await client.query('COMMIT');
      return { replayed: false, payment };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async handleWebhook(rawBody: Buffer, signature: string | undefined): Promise<{ received: true } | { code: 'DUPLICATE_EVENT' }> {
    await this.limits.hit(`webhook:${currentIp()}`, 10_000, 60 * 60 * 1000, 'RATE_LIMITED');
    // The route is not registered in production either.
    if (this.env.APP_ENV === 'production') throw new ApiException(404, 'NOT_FOUND');
    if (!mockSignatureMatches(this.env.MOCK_PAY_SECRET, rawBody, signature)) throw new ApiException(401, 'INVALID_SIGNATURE');
    return this.applyCapture(parseWebhook(rawBody));
  }

  /**
   * A signed WeChat Pay or Alipay callback. Anything not answered with success is delivered again by the provider, so
   * every path is safe to repeat.
   */
  async handleProviderNotification(
    channel: 'wechatpay' | 'alipay',
    headers: Record<string, string | string[] | undefined>,
    rawBody: Buffer,
  ): Promise<{ received: true } | { code: 'DUPLICATE_EVENT' }> {
    await this.limits.hit(`webhook:${currentIp()}`, 10_000, 60 * 60 * 1000, 'RATE_LIMITED');
    if (this.payments.channel !== channel || !this.payments.parseNotification) return this.rejectLiveWebhook();
    let notice: PaymentNotification;
    try {
      // The real time, not the service clock tests move: it guards against replay.
      notice = this.payments.parseNotification({ headers, rawBody, now: new Date() });
    } catch (error) {
      if (!(error instanceof NotificationRejected)) throw error;
      // Signed by the provider but not for us, or unreadable: a configuration fault somebody has to see.
      if (error.reason === 'merchant' || error.reason === 'malformed') {
        this.logger.error(`ALERT payment_notification_rejected channel=${channel} reason=${error.reason}`);
      }
      if (error.reason === 'signature' || error.reason === 'stale') throw new ApiException(401, 'INVALID_SIGNATURE');
      throw new ApiException(400, 'VALIDATION_FAILED');
    }
    if (notice.kind === 'ignored') return { received: true };
    const intentId = asUuid(notice.outTradeNo);
    if (!intentId) throw new ApiException(404, 'NOT_FOUND');
    return notice.kind === 'capture' ? this.notifiedCapture(channel, intentId, notice) : this.notifiedRefund(intentId, notice);
  }

  private async notifiedCapture(
    channel: string,
    intentId: string,
    notice: { providerTransactionId: string; amountFen: number },
  ): Promise<{ received: true } | { code: 'DUPLICATE_EVENT' }> {
    const found = await this.pool.query<{ provider: string; amount_fen: number }>(
      `SELECT provider, amount_fen FROM core_commerce.payment_intent WHERE id = $1`,
      [intentId],
    );
    const intent = found.rows[0];
    if (!intent || intent.provider !== channel) {
      this.logger.error(`ALERT payment_notification_unknown paymentIntentId=${intentId} channel=${channel}`);
      throw new ApiException(404, 'NOT_FOUND');
    }
    if (intent.amount_fen !== notice.amountFen) {
      this.logger.error(`ALERT payment_amount_mismatch paymentIntentId=${intentId}`);
      throw new ApiException(400, 'VALIDATION_FAILED');
    }
    return this.applyCapture({ outTradeNo: intentId, amountFen: notice.amountFen, prepayId: notice.providerTransactionId });
  }

  /** The provider says how one of our refunds ended. Completing it here and by the retry timer books it once. */
  private async notifiedRefund(
    intentId: string,
    notice: { outRefundNo: string; providerRefundId: string; amountFen: number; succeeded: boolean },
  ): Promise<{ received: true } | { code: 'DUPLICATE_EVENT' }> {
    // Automatic refunds are `auto:{transaction}`, which WeChat only accepts as `auto_{transaction}`.
    const found = await this.pool.query<{ id: string; amount_fen: number; status: string; created_by: string; out_refund_no: string }>(
      `SELECT r.id, r.amount_fen, r.status, r.created_by, r.out_refund_no FROM core_commerce.refund AS r
         JOIN core_commerce.payment_intent AS i ON i.order_id = r.order_id AND i.id = $1
       WHERE r.out_refund_no = $2 OR r.out_refund_no = regexp_replace($2, '^auto_', 'auto:')`,
      [intentId, notice.outRefundNo],
    );
    const refund = found.rows[0];
    if (!refund || refund.amount_fen !== notice.amountFen) {
      this.logger.error(`ALERT refund_notification_mismatch paymentIntentId=${intentId}`);
      throw new ApiException(refund ? 400 : 404, refund ? 'VALIDATION_FAILED' : 'NOT_FOUND');
    }
    if (refund.status === 'succeeded') return { code: 'DUPLICATE_EVENT' };
    if (!notice.succeeded) {
      // Stays owed: it keeps being retried and a person is told now.
      this.logger.error(`ALERT refund_rejected_by_provider refundId=${refund.id}`);
      await this.noteRefundFailure(refund.out_refund_no, new Error('the provider reports the refund did not go through'));
      return { received: true };
    }
    if (refund.created_by === 'system') {
      await this.persistAutoRefund(refund.out_refund_no, notice.providerRefundId, intentId, refund.amount_fen);
    } else {
      await this.completeRefundLedger('payment-notify', {
        refundId: refund.id,
        outRefundNo: refund.out_refund_no,
        paymentIntentId: intentId,
        amountFen: refund.amount_fen,
        providerRefundId: notice.providerRefundId,
      });
    }
    return { received: true };
  }

  /** The provider took the money: from its callback, or found by asking it. Safe to run any number of times. */
  private async applyCapture(parsed: {
    outTradeNo: string;
    amountFen: number;
    prepayId: string;
  }): Promise<{ received: true } | { code: 'DUPLICATE_EVENT' }> {
    const confirmed: HeldLine[] = [];
    const client = await this.pool.connect();
    let autoRefund: { orderId: string; paymentIntentId: string; outRefundNo: string; amountFen: number } | null = null;
    let committed = false;
    try {
      await client.query('BEGIN');
      const duplicate = await client.query(
        `SELECT 1 FROM core_commerce.payment_ledger WHERE provider_transaction_id = $1 AND entry_type = 'capture'`,
        [parsed.prepayId],
      );
      if ((duplicate.rowCount ?? 0) > 0) {
        await client.query('COMMIT');
        committed = true;
        await this.finishAutoRefund(parsed.prepayId);
        return { code: 'DUPLICATE_EVENT' };
      }
      const intent = await client.query<{ id: string; order_id: string; provider: 'mock' | 'wechatpay' | 'alipay'; amount_fen: number; status: string }>(
        `SELECT id, order_id, provider, amount_fen, status FROM core_commerce.payment_intent WHERE id = $1 FOR UPDATE`,
        [parsed.outTradeNo],
      );
      const payment = intent.rows[0];
      if (!payment) throw new ApiException(404, 'NOT_FOUND');
      const order = await this.lockOrder(client, payment.order_id);
      if (!order) throw new ApiException(404, 'NOT_FOUND');
      if (payment.amount_fen !== parsed.amountFen || order.payable_fen !== parsed.amountFen) {
        throw new ApiException(400, 'VALIDATION_FAILED');
      }
      // A concurrent delivery of the same capture may have committed while this one waited for the lock.
      const settled = await client.query(
        `SELECT 1 FROM core_commerce.payment_ledger WHERE provider_transaction_id = $1 AND entry_type = 'capture'`,
        [parsed.prepayId],
      );
      if ((settled.rowCount ?? 0) > 0) {
        await client.query('COMMIT');
        committed = true;
        await this.finishAutoRefund(parsed.prepayId);
        return { code: 'DUPLICATE_EVENT' };
      }
      const lineRows = await this.lockLines(client, order.id);
      const expired = new Date(order.expires_at).getTime() <= this.clock().getTime();
      const canConfirm = order.status === 'pending_payment' && !expired && payment.status !== 'cancelled';
      const paidAt = this.clock();
      if (!canConfirm) {
        if (order.status === 'pending_payment' && expired) await this.cancelLocked(client, order, lineRows, 'payment_timeout');
        autoRefund = await this.recordCaptureRefund(client, order, payment, parsed.prepayId, parsed.amountFen, paidAt);
        await client.query('COMMIT');
        committed = true;
      } else {
        for (const line of lineRows) {
          const provider = this.extensions.checkoutLine(line.line_type);
          if (!provider) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
          try {
            await provider.confirm(line.ref_id ?? '', order.id);
          } catch {
            throw new ApiException(422, 'LINE_PROVIDER_ERROR');
          }
          confirmed.push({ provider, refId: line.ref_id ?? '', orderId: order.id });
        }
        const allAuto = lineRows.length > 0 && lineRows.every((line) => line.auto_fulfill);
        const nextStatus: OrderStatus = allAuto ? 'fulfilled' : 'paid';
        const display = orderDisplayStatus(nextStatus, lineRows[0] ? lineDisplay(lineRows[0]) : undefined);
        await client.query(
          `UPDATE core_commerce."order"
           SET status = $2, display_status_key = $3, paid_at = $4, fulfilled_at = $5, updated_at = $4
           WHERE id = $1`,
          [order.id, nextStatus, display.key, paidAt, allAuto ? paidAt : null],
        );
        await client.query(
          `UPDATE core_commerce.payment_intent
           SET status = 'succeeded', provider_intent_id = $2, updated_at = $3
           WHERE id = $1`,
          [payment.id, parsed.prepayId, paidAt],
        );
        await client.query(
          `INSERT INTO core_commerce.payment_ledger
            (id, order_id, payment_intent_id, entry_type, amount_fen, provider_transaction_id, created_at)
           VALUES ($1, $2, $3, 'capture', $4, $5, $6)`,
          [randomUUID(), order.id, payment.id, parsed.amountFen, parsed.prepayId, paidAt],
        );
        await this.events.publish(
          'order.paid',
          {
            orderId: order.id,
            buyerUserId: order.buyer_user_id,
            paidAt: paidAt.toISOString(),
            provider: payment.provider,
            providerTransactionId: parsed.prepayId,
            lines: lineRows.map(eventLine),
            occurredAt: paidAt.toISOString(),
          },
          client,
        );
        await client.query('COMMIT');
        committed = true;
      }
      if (autoRefund) await this.finishAutoRefund(parsed.prepayId);
      return { received: true };
    } catch (error) {
      if (!committed) {
        await client.query('ROLLBACK');
        await releaseHeld(confirmed);
      }
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Asks the provider about payments it never called back about, and settles the ones it says were paid exactly as the
   * callback would have.
   */
  async recoverPayments(now = this.clock(), orderId: string | null = null): Promise<number> {
    if (!this.payments.queryPayment) return 0;
    const open = await this.pool.query<{ id: string; amount_fen: number }>(
      `SELECT i.id, i.amount_fen FROM core_commerce.payment_intent AS i
         JOIN core_commerce."order" AS o ON o.id = i.order_id
       WHERE i.status = 'requires_action' AND i.provider_intent_id IS NOT NULL
         AND ($2::uuid IS NOT NULL AND i.order_id = $2::uuid OR $2::uuid IS NULL
           AND i.created_at > $1::timestamptz - make_interval(secs => $3) AND i.created_at <= $1::timestamptz - interval '1 minute'
           AND (i.checked_at IS NULL OR i.checked_at <= $1::timestamptz
             - CASE WHEN o.status = 'pending_payment' THEN interval '50 seconds' ELSE interval '30 minutes' END))
       ORDER BY i.checked_at NULLS FIRST, i.created_at LIMIT 100`,
      [now, orderId, RECOVERY_WINDOW_MS / 1000],
    );
    let recovered = 0;
    for (const intent of open.rows) {
      try {
        await this.pool.query(`UPDATE core_commerce.payment_intent SET checked_at = $2 WHERE id = $1`, [intent.id, now]);
        const found = await this.payments.queryPayment({ outTradeNo: intent.id });
        if (!found.paid || !found.providerTransactionId) continue;
        if (found.amountFen !== intent.amount_fen) {
          this.logger.error(`ALERT payment_amount_mismatch paymentIntentId=${intent.id}`);
          continue;
        }
        const result = await this.applyCapture({ outTradeNo: intent.id, amountFen: found.amountFen, prepayId: found.providerTransactionId });
        if ('received' in result) {
          recovered += 1;
          this.logger.warn(`recovered a payment with no callback: paymentIntentId=${intent.id}`);
        }
      } catch {
        this.logger.error(`payment recovery failed: paymentIntentId=${intent.id}`);
      }
    }
    return recovered;
  }

  /** Sends every unfinished refund whose turn has come. Never a second refund: the same row, the same `outRefundNo`. */
  async retryDueRefunds(now = this.clock()): Promise<{ attempted: number; succeeded: number }> {
    const due = await this.pool.query<PendingRefundRow>(
      `SELECT id, order_id, amount_fen, out_refund_no, provider_refund_id, created_by FROM core_commerce.refund
       WHERE status = 'pending' AND COALESCE(next_attempt_at, created_at + interval '2 minutes') <= $1
         AND (in_flight = false OR claimed_at IS NULL OR claimed_at < clock_timestamp() - interval '30 seconds')
       ORDER BY next_attempt_at NULLS FIRST, created_at LIMIT 100`,
      [now],
    );
    let succeeded = 0;
    for (const row of due.rows) {
      try {
        await this.sendPending('commerce-retry', row);
        succeeded += 1;
      } catch (error) {
        if (error instanceof RefundOnItsWay) continue;
        this.logger.warn(`refund ${row.id} not sent: ${error instanceof Error ? error.message : 'error'}`);
        // A refusal before the provider was reached (claimed elsewhere, outcome unknown) still has to wait its turn.
        await this.pool.query(
          `UPDATE core_commerce.refund SET next_attempt_at = $2 WHERE id = $1 AND status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= $2)`,
          [row.id, new Date(now.getTime() + (RETRY_DELAYS_MS[1] as number))],
        );
      }
    }
    return { attempted: due.rows.length, succeeded };
  }

  /** A person asking for it now: the backoff is ignored, every other protection stays. */
  async retryRefund(adminId: string, refundId: string): Promise<AdminRefundItem> {
    if (!UUID_RE.test(refundId)) throw new ApiException(404, 'NOT_FOUND');
    const found = await this.pool.query<PendingRefundRow & { status: string }>(
      `SELECT id, order_id, amount_fen, out_refund_no, provider_refund_id, created_by, status FROM core_commerce.refund WHERE id = $1`,
      [refundId],
    );
    const row = found.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    if (row.status === 'pending') {
      await this.audit.append({
        actorType: 'admin',
        actorId: adminId,
        action: 'admin.refund_retry',
        targetType: 'order',
        targetId: row.order_id,
        metadata: { refundId },
      });
      try {
        await this.sendPending(adminId, row);
      } catch (error) {
        if (error instanceof ApiException && !(error instanceof RefundOnItsWay)) throw error;
        if (!(error instanceof RefundOnItsWay)) throw new ApiException(503, 'PAYMENT_PROVIDER_UNAVAILABLE');
      }
    }
    const [item] = (await this.listRefunds({ id: refundId })).items;
    return item as AdminRefundItem;
  }

  async listRefunds(query: {
    id?: string;
    status?: string;
    alerted?: string;
    cursor?: string;
    limit?: string;
  }): Promise<{ items: AdminRefundItem[]; nextCursor: string | null }> {
    const limit = query.limit === undefined || query.limit === '' ? 50 : Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ApiException(400, 'VALIDATION_FAILED');
    const status = query.status || (query.id ? null : 'pending');
    if (status && !['pending', 'succeeded', 'failed', 'all'].includes(status)) throw new ApiException(400, 'VALIDATION_FAILED');
    const decoded = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !decoded) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await this.pool.query<{
      id: string;
      order_id: string;
      order_no: string;
      amount_fen: number;
      status: AdminRefundItem['status'];
      created_by: string;
      request_key: string | null;
      reason_code: string;
      line_types: string[] | null;
      attempt_count: number;
      alerted_at: Date | null;
      last_error: string | null;
      last_attempt_at: Date | null;
      next_attempt_at: Date | null;
      created_at: Date;
      accepted_at: Date | null;
    }>(
      `SELECT r.id, r.order_id, o.order_no, r.amount_fen, r.status, r.created_by, r.request_key, r.reason_code,
              (SELECT array_agg(DISTINCT l.line_type) FROM core_commerce.order_line AS l
                WHERE l.order_id = r.order_id AND (r.allocations IS NULL
                  OR l.id::text IN (SELECT a->>'lineId' FROM jsonb_array_elements(r.allocations) AS a))) AS line_types,
              r.attempt_count, r.alerted_at, r.last_error, r.last_attempt_at, r.next_attempt_at, r.created_at, r.accepted_at
       FROM core_commerce.refund AS r JOIN core_commerce."order" AS o ON o.id = r.order_id
       WHERE ($1::uuid IS NULL OR r.id = $1) AND ($2::text IS NULL OR $2 = 'all' OR r.status = $2)
         AND ($3::boolean = false OR r.alerted_at IS NOT NULL)
         AND ($4::timestamptz IS NULL OR date_trunc('milliseconds', r.created_at) < $4
           OR (date_trunc('milliseconds', r.created_at) = $4 AND r.id < $5::uuid))
       ORDER BY date_trunc('milliseconds', r.created_at) DESC, r.id DESC LIMIT $6`,
      [query.id ?? null, status, query.alerted === 'true', decoded?.at ?? null, decoded?.id ?? null, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => ({
        id: row.id,
        orderId: row.order_id,
        orderNo: row.order_no,
        amountFen: row.amount_fen,
        status: row.status,
        source: row.created_by === 'system' ? 'system' : adminRequester(row.request_key ?? undefined) ? 'admin' : 'module',
        reasonCode: row.reason_code,
        lineTypes: row.line_types ?? [],
        attempts: row.attempt_count,
        alerted: row.alerted_at !== null,
        lastError: publicRefundError(row.last_error),
        lastAttemptAt: row.last_attempt_at?.toISOString() ?? null,
        nextAttemptAt: row.status === 'pending' ? (row.next_attempt_at?.toISOString() ?? null) : null,
        createdAt: row.created_at.toISOString(),
        processing: row.status === 'pending' && row.accepted_at !== null,
      })),
      nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
    };
  }

  /** True when the order was settled at the venue rather than through a payment provider. */
  async isOfflinePaid(orderId: string): Promise<boolean> {
    const found = await this.pool.query(`SELECT 1 FROM core_commerce."order" WHERE id = $1 AND payment_method = 'offline'`, [orderId]);
    return (found.rowCount ?? 0) > 0;
  }

  /**
   * Money taken at the desk never passed a provider, so it cannot be sent back through one: staff hand it over and
   * this records that they owe it. Returns false for an order that was not paid offline. Recording twice is a no-op.
   */
  async recordOfflineRefund(
    actorId: string,
    orderId: string,
    line: { type: string; refId: string },
    reason: { code: string; text: string },
  ): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const order = await this.lockOrder(client, orderId);
      if (!order) throw new ApiException(404, 'NOT_FOUND');
      const offline = await client.query(`SELECT 1 FROM core_commerce."order" WHERE id = $1 AND payment_method = 'offline'`, [orderId]);
      if ((offline.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return false;
      }
      const lines = await this.lockLines(client, orderId);
      const target = lines.find((item) => item.line_type === line.type && item.ref_id === line.refId);
      const amountFen = target ? target.amount_fen - target.refunded_fen : 0;
      if (!target || amountFen <= 0) {
        await client.query('COMMIT');
        return true;
      }
      const now = this.clock();
      const refundId = randomUUID();
      await client.query(`UPDATE core_commerce.order_line SET refunded_fen = amount_fen WHERE id = $1`, [target.id]);
      await client.query(
        `INSERT INTO core_commerce.refund
          (id, order_id, amount_fen, reason_code, reason_text, status, out_refund_no, created_by, created_at, allocations)
         VALUES ($1, $2, $3, $4, $5, 'succeeded', $6, 'admin', $7, $8::jsonb)`,
        [refundId, orderId, amountFen, reason.code, reason.text, `offline:${refundId}`, now, JSON.stringify([{ lineId: target.id, amountFen }])],
      );
      const partial = lines.some((item) => item.id !== target.id && item.refunded_fen < item.amount_fen);
      const status: OrderStatus = partial ? 'partially_refunded' : 'refunded';
      await client.query(`UPDATE core_commerce."order" SET status = $2, display_status_key = $3, updated_at = $4 WHERE id = $1`, [
        orderId,
        status,
        orderDisplayStatus(status, undefined).key,
        now,
      ]);
      await this.events.publish(
        'order.refunded',
        {
          orderId,
          refundId,
          amountFen,
          partial,
          source: 'module',
          lines: [{ lineType: target.line_type, refId: target.ref_id, amountFen }],
          occurredAt: now.toISOString(),
        },
        client,
      );
      await this.audit.append({
        actorType: 'user',
        actorId,
        action: 'commerce.offline_refund_recorded',
        targetType: 'order',
        targetId: orderId,
        metadata: { refundId, amountFen, reasonCode: reason.code, partial },
        client,
      });
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async refund(
    actorId: string,
    orderId: string,
    body: { amountFen: number; reasonCode: string; reasonText: string },
    options: RefundOptions = {},
  ): Promise<RefundResult> {
    if (!UUID_RE.test(orderId)) throw new ApiException(404, 'NOT_FOUND');
    try {
      return await this.refundAttempt(actorId, orderId, body, options);
    } catch (error) {
      if (!isRetryableDbConflict(error)) throw error;
    }
    try {
      return await this.refundAttempt(actorId, orderId, body, options);
    } catch (error) {
      if (isRetryableDbConflict(error)) throw new ApiException(409, 'ORDER_NOT_REFUNDABLE');
      throw error;
    }
  }

  /** A pending refund is retried by `retryDueRefunds`; this puts the old ones in the log as well. */
  async warnStaleRefunds(now = this.clock()): Promise<number> {
    const rows = await this.pool.query<{ id: string }>(
      `SELECT id FROM core_commerce.refund WHERE status = 'pending' AND created_at <= $1 ORDER BY created_at`,
      [new Date(now.getTime() - STALE_REFUND_MS)],
    );
    if (rows.rows.length > 0) {
      const sample = rows.rows.slice(0, 20).map((row) => row.id);
      this.logger.warn(`${rows.rows.length} refunds still pending, oldest: ${sample.join(', ')}`);
    }
    return rows.rows.length;
  }

  private async refundAttempt(
    actorId: string,
    orderId: string,
    body: { amountFen: number; reasonCode: string; reasonText: string },
    options: RefundOptions,
  ): Promise<RefundResult> {
    const reserved = await this.reserveRefund(orderId, body, options);
    if (reserved.done) return { ...(await this.loadRefundResult(reserved.refundId, reserved.amountFen)), replayed: true };
    return this.dispatchRefund(actorId, reserved);
  }

  private async sendPending(actorId: string, row: PendingRefundRow): Promise<unknown> {
    if (row.created_by === 'system') {
      if (await this.finishAutoRefund(row.out_refund_no.slice('auto:'.length))) return;
      throw new RefundOnItsWay(row.id, row.amount_fen);
    }
    const client = await this.pool.connect();
    let paymentIntentId: string | null;
    try {
      paymentIntentId = await this.payingIntentId(client, row.order_id);
    } finally {
      client.release();
    }
    if (!paymentIntentId) throw new ApiException(409, 'ORDER_NOT_REFUNDABLE');
    return this.dispatchRefund(actorId, {
      refundId: row.id,
      outRefundNo: row.out_refund_no,
      paymentIntentId,
      amountFen: row.amount_fen,
      providerRefundId: row.provider_refund_id,
    });
  }

  private async dispatchRefund(actorId: string, reserved: ReservedRefund): Promise<RefundResult> {
    const claim = await this.claimPendingRefund('id', reserved.refundId);
    if (!claim) {
      const before = await this.refundState(reserved.outRefundNo);
      // Whoever held it has finished: there is nothing to look up and nothing failed.
      if (before.status === 'succeeded') {
        return { ...(await this.loadRefundResult(reserved.refundId, reserved.amountFen)), replayed: true };
      }
      if (!before.accepted) {
        const resumed = await this.resumeStartedRefund(actorId, reserved);
        if (resumed) return resumed;
      }
      const durable = await this.waitForAutoRefund(reserved.outRefundNo);
      if (!durable) {
        if ((await this.refundState(reserved.outRefundNo)).accepted) throw new RefundOnItsWay(reserved.refundId, reserved.amountFen);
        throw new ApiException(503, 'PAYMENT_PROVIDER_UNAVAILABLE');
      }
      // Another request sent it; this one only reports it.
      return { ...(await this.loadRefundResult(reserved.refundId, reserved.amountFen)), replayed: true };
    }
    try {
      const providerRefundId =
        reserved.providerRefundId ??
        (await this.providerRefundOnce({
          outRefundNo: reserved.outRefundNo,
          outTradeNo: reserved.paymentIntentId,
          amountFen: reserved.amountFen,
        }));
      if (this.abandonProviderRefundId) {
        this.abandonProviderRefundId = false;
        await this.releaseAutoRefundClaim(reserved.outRefundNo);
        throw new ApiException(500, 'INTERNAL_ERROR');
      }
      return await this.completeRefundLedger(actorId, { ...reserved, providerRefundId });
    } catch (error) {
      await this.releaseAutoRefundClaim(reserved.outRefundNo);
      if (isRetryableDbConflict(error)) throw error;
      if (error instanceof ProviderRefundPending) {
        await this.noteRefundAccepted(reserved.outRefundNo);
        throw new RefundOnItsWay(reserved.refundId, reserved.amountFen);
      }
      await this.noteRefundFailure(reserved.outRefundNo, error);
      // Once accepted, a status question that fails does not take the news back. Repeated failure still alerts.
      if ((await this.refundState(reserved.outRefundNo)).accepted) throw new RefundOnItsWay(reserved.refundId, reserved.amountFen);
      if (error instanceof ApiException) throw error;
      throw new ApiException(503, 'PAYMENT_PROVIDER_UNAVAILABLE');
    }
  }

  private async refundState(outRefundNo: string): Promise<{ status: string; accepted: boolean }> {
    const found = await this.pool.query<{ status: string; accepted: boolean }>(
      `SELECT status, accepted_at IS NOT NULL AS accepted FROM core_commerce.refund WHERE out_refund_no = $1`,
      [outRefundNo],
    );
    return found.rows[0] ?? { status: 'unknown', accepted: false };
  }

  /** Asked again soon at first, then hourly. Not a failed attempt; one that never completes is raised once. */
  private async noteRefundAccepted(outRefundNo: string): Promise<void> {
    const now = this.clock();
    const noted = await this.pool.query<{ id: string; order_id: string; stuck: boolean }>(
      `UPDATE core_commerce.refund SET accepted_at = COALESCE(accepted_at, $2), last_attempt_at = $2, last_error = NULL,
         next_attempt_at = $2::timestamptz + CASE
           WHEN $2::timestamptz - COALESCE(accepted_at, $2) < interval '10 minutes' THEN interval '1 minute'
           WHEN $2::timestamptz - COALESCE(accepted_at, $2) < interval '1 hour' THEN interval '10 minutes'
           ELSE interval '1 hour' END
       WHERE out_refund_no = $1 AND status = 'pending'
       RETURNING id, order_id, $2::timestamptz - accepted_at > make_interval(days => $3) AS stuck`,
      [outRefundNo, now, ACCEPTED_ALERT_DAYS],
    );
    const row = noted.rows[0];
    if (!row?.stuck) return;
    const first = await this.pool.query(`UPDATE core_commerce.refund SET alerted_at = $2 WHERE id = $1 AND alerted_at IS NULL`, [row.id, now]);
    if (first.rowCount === 1) this.logger.error(`ALERT refund_not_completing refundId=${row.id} orderId=${row.order_id}`);
  }

  /** Books the next attempt and, after repeated failure, raises the alert once. */
  private async noteRefundFailure(outRefundNo: string, error: unknown): Promise<void> {
    const now = this.clock();
    const message = (error instanceof Error ? error.message : 'unknown error').slice(0, 200);
    const noted = await this.pool.query<{ id: string; order_id: string; attempt_count: number; alerted: boolean }>(
      `UPDATE core_commerce.refund SET attempt_count = attempt_count + 1, last_attempt_at = $2, last_error = $3,
         next_attempt_at = $2::timestamptz + make_interval(secs => ($4::int[])[LEAST(attempt_count + 1, cardinality($4::int[]))])
       WHERE out_refund_no = $1 AND status = 'pending'
       RETURNING id, order_id, attempt_count, alerted_at IS NOT NULL AS alerted`,
      [outRefundNo, now, message, RETRY_DELAYS_MS.map((delay) => delay / 1000)],
    );
    const row = noted.rows[0];
    if (!row || row.alerted || row.attempt_count < REFUND_ALERT_ATTEMPTS) return;
    const first = await this.pool.query(`UPDATE core_commerce.refund SET alerted_at = $2 WHERE id = $1 AND alerted_at IS NULL`, [row.id, now]);
    if (first.rowCount !== 1) return;
    this.logger.error(`ALERT refund_retry_failing refundId=${row.id} orderId=${row.order_id} attempts=${row.attempt_count}`);
    await this.audit.append({
      actorType: 'system',
      actorId: 'commerce',
      action: 'commerce.refund_failing',
      targetType: 'order',
      targetId: row.order_id,
      metadata: { refundId: row.id, attempts: row.attempt_count },
    });
  }

  /** A line's booking moved: update what the buyer reads. Price and title stay. Runs in the caller's transaction. */
  async relabelLine(
    client: PoolClient,
    orderId: string,
    line: { type: string; refId: string },
    text: { subtitle: string; metadata: Record<string, unknown> },
  ): Promise<void> {
    await client.query(
      `UPDATE core_commerce.order_line SET subtitle = $4, metadata = metadata || $5::jsonb
       WHERE order_id = $1 AND line_type = $2 AND ref_id = $3`,
      [orderId, line.type, line.refId, text.subtitle, JSON.stringify(text.metadata)],
    );
  }

  /** What an admin is told about a refund the provider has accepted but not completed. */
  async refundOnItsWay(accepted: RefundOnItsWay): Promise<RefundResult> {
    return this.loadRefundResult(accepted.refundId, accepted.amountFen);
  }

  async markOrderFulfilled(orderId: string): Promise<void> {
    if (!UUID_RE.test(orderId)) return;
    const now = this.clock();
    const display = orderDisplayStatus('fulfilled', undefined);
    await this.pool.query(
      `UPDATE core_commerce."order"
       SET status = 'fulfilled', display_status_key = $2, fulfilled_at = COALESCE(fulfilled_at, $3), updated_at = $3
       WHERE id = $1 AND status = 'paid'`,
      [orderId, display.key, now],
    );
  }

  async expireDue(now = this.clock()): Promise<number> {
    const rows = await this.pool.query<{ id: string }>(
      `SELECT id FROM core_commerce."order" WHERE status = 'pending_payment' AND expires_at <= $1`,
      [now],
    );
    let count = 0;
    for (const row of rows.rows) {
      // The callback may simply be lost: a buyer who did pay keeps the order.
      await this.recoverPayments(now, row.id).catch(() => this.logger.error(`payment recovery failed: orderId=${row.id}`));
      const cancelled = await this.cancelPending(row.id, 'payment_timeout', null);
      if (cancelled) count += 1;
    }
    return count;
  }

  async reconcileNightly(): Promise<void> {
    const businessDate = shanghaiDate(this.clock());
    try {
      await this.reconcile(businessDate);
    } catch (error) {
      if (!(error instanceof NotImplementedError)) throw error;
      // Saying nothing would read as "checked and matching".
      this.logger.error(`ALERT reconciliation_unavailable businessDate=${businessDate}: compare the merchant statement by hand`);
    }
  }

  async reconcile(
    businessDate: string,
    statement?: StatementEntry[],
  ): Promise<{ businessDate: string; status: 'ok' | 'alert'; discrepancyCount: number }> {
    if (!DAY_RE.test(businessDate)) throw new ApiException(400, 'VALIDATION_FAILED');
    const external = statement ?? (await this.fetchStatement());
    const ledger = await this.pool.query<{ provider_transaction_id: string; entry_type: 'capture' | 'refund'; amount_fen: number; out_trade_no: string }>(
      `SELECT ledger.provider_transaction_id, ledger.entry_type, ledger.amount_fen, intent.id AS out_trade_no
       FROM core_commerce.payment_ledger AS ledger
       JOIN core_commerce.payment_intent AS intent ON intent.id = ledger.payment_intent_id
       WHERE (ledger.created_at AT TIME ZONE 'Asia/Shanghai')::date = $1::date`,
      [businessDate],
    );
    const ledgerEntries: StatementEntry[] = ledger.rows.map((row) => ({
      providerTransactionId: row.provider_transaction_id,
      entryType: row.entry_type,
      amountFen: row.amount_fen,
      outTradeNo: row.out_trade_no,
    }));
    const sameDay = statementForDay(external, businessDate);
    const diff = reconciliationDiff(ledgerEntries, sameDay);
    const count = diff.length;
    const status = count === 0 ? 'ok' : 'alert';
    const reportStorageKey = `commerce/reconciliation/${businessDate}.json`;
    const compared = { ledger: ledgerEntries, statement: sameDay };
    const now = this.clock();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO core_commerce.reconciliation_run
          (id, business_date, status, discrepancy_count, report_storage_key, compared, diff, created_at)
         VALUES ($1, $2::date, $3, $4, $5, $6::jsonb, $7::jsonb, $8)
         ON CONFLICT (business_date) DO UPDATE
           SET status = EXCLUDED.status,
               discrepancy_count = EXCLUDED.discrepancy_count,
               report_storage_key = EXCLUDED.report_storage_key,
               compared = EXCLUDED.compared,
               diff = EXCLUDED.diff`,
        [randomUUID(), businessDate, status, count, reportStorageKey, JSON.stringify(compared), JSON.stringify(diff), now],
      );
      await this.audit.append({
        actorType: 'system',
        actorId: 'commerce',
        action: 'commerce.reconciliation_completed',
        targetType: 'reconciliation_run',
        targetId: businessDate,
        metadata: { discrepancyCount: count, status },
        client,
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return { businessDate, status, discrepancyCount: count };
  }

  private async priceLines(userId: string | null, body: CreateOrderBody): Promise<PreparedLine[]> {
    // Such a line shares its order with nothing: cancelling the order to give its place up would drop the others.
    if (body.lines.length > 1 && body.lines.some((line) => this.extensions.checkoutLine(line.type)?.soleLine)) {
      throw new ApiException(422, 'LINE_PROVIDER_ERROR');
    }
    const prepared: PreparedLine[] = [];
    for (const line of body.lines) {
      const provider = this.extensions.checkoutLine(line.type);
      if (!provider) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
      let priced: CheckoutPricedLine;
      try {
        priced = await provider.priceLine({
          buyerUserId: userId,
          type: line.type,
          refId: line.refId ?? null,
          quantity: line.quantity,
        });
      } catch {
        throw new ApiException(422, 'LINE_PROVIDER_ERROR');
      }
      const checked = checkPriced(priced, line.quantity);
      prepared.push({
        id: randomUUID(),
        type: line.type,
        clientRefId: line.refId ?? null,
        provider,
        priced,
        quantity: line.quantity,
        holdTtlSeconds: checked.holdTtlSeconds,
        lineTotalFen: checked.lineTotalFen,
      });
    }
    return prepared;
  }

  private async insertOrder(
    userId: string | null,
    storageKey: string,
    body: CreateOrderBody,
    prepared: PreparedLine[],
    metadata: Record<string, unknown> = {},
    withinTransaction?: (client: PoolClient, orderId: string) => Promise<void>,
  ): Promise<{ replayed: boolean; order: OrderView }> {
    const createdAt = this.clock();
    const totals = orderTotals(prepared.map((line) => ({ unitPriceFen: line.priced.unitPriceFen, quantity: line.quantity })));
    const expiresAt = new Date(createdAt.getTime() + paymentWindowSeconds(prepared) * 1000);
    const display = orderDisplayStatus('pending_payment', undefined);
    const orderId = randomUUID();
    const held: HeldLine[] = [];
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const sequence = await client.query<{ order_no: string }>(
        `SELECT 'AY' || lpad(nextval('core_commerce.order_no_seq')::text, 8, '0') AS order_no`,
      );
      const orderNo = sequence.rows[0]?.order_no;
      if (!orderNo) throw new ApiException(500, 'INTERNAL_ERROR');
      await client.query(
        `INSERT INTO core_commerce."order"
          (id, order_no, buyer_user_id, status, display_status_key, subtotal_fen, discount_fen, total_fen, payable_fen,
           currency, payee_type, expires_at, idempotency_key, metadata, created_at, updated_at)
         VALUES ($1, $2, $3, 'pending_payment', $4, $5, $6, $7, $8, 'CNY', 'platform', $9, $10, $12::jsonb, $11, $11)`,
        [
          orderId,
          orderNo,
          userId,
          display.key,
          totals.subtotalFen,
          totals.discountFen,
          totals.totalFen,
          totals.payableFen,
          expiresAt,
          storageKey,
          createdAt,
          JSON.stringify(metadata),
        ],
      );
      for (const [index, line] of prepared.entries()) {
        const lineDisplayStatus = line.priced.displayStatus;
        await client.query(
          `INSERT INTO core_commerce.order_line
            (id, order_id, line_type, ref_type, ref_id, line_ref_id, member_id, hold_ttl_seconds, title, subtitle,
             display_status_key, auto_fulfill, quantity, unit_price_fen, line_total_fen, amount_fen, refunded_fen,
             provider_module_id, metadata, snapshot)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 0, $17, $18::jsonb, $19::jsonb)`,
          [
            line.id,
            orderId,
            line.type,
            line.priced.refType,
            line.priced.refId,
            line.clientRefId,
            line.priced.memberId,
            line.holdTtlSeconds,
            line.priced.title,
            line.priced.subtitle,
            lineDisplayStatus.key,
            line.priced.autoFulfill,
            line.quantity,
            line.priced.unitPriceFen,
            line.lineTotalFen,
            line.lineTotalFen,
            line.provider.moduleId ?? 'commerce',
            JSON.stringify(line.priced.metadata),
            JSON.stringify({ position: index, displayStatus: lineDisplayStatus }),
          ],
        );
      }
      const row: OrderRow = {
        id: orderId,
        order_no: orderNo,
        buyer_user_id: userId,
        status: 'pending_payment',
        display_status_key: display.key,
        subtotal_fen: totals.subtotalFen,
        discount_fen: totals.discountFen,
        total_fen: totals.totalFen,
        payable_fen: totals.payableFen,
        currency: 'CNY',
        payee_type: 'platform',
        expires_at: expiresAt,
        paid_at: null,
        fulfilled_at: null,
        cancelled_at: null,
        cancel_reason: null,
        created_at: createdAt,
      };
      const storedLines = await client.query<LineRow>(
        `SELECT id, order_id, line_type, ref_type, ref_id, member_id, title, subtitle, display_status_key, auto_fulfill,
                quantity, unit_price_fen, line_total_fen, amount_fen, refunded_fen, metadata, snapshot
         FROM core_commerce.order_line WHERE order_id = $1 ORDER BY (snapshot->>'position')::int, id`,
        [orderId],
      );
      const view = presentOrder(row, storedLines.rows);
      await this.events.publish(
        'order.created',
        {
          orderId,
          buyerUserId: userId,
          totalFen: totals.totalFen,
          lines: storedLines.rows.map(eventLine),
          occurredAt: createdAt.toISOString(),
        },
        client,
      );
      await this.writeIdempotency(client, storageKey, sha256Hex(JSON.stringify(body)), view);
      if (withinTransaction) await withinTransaction(client, orderId);
      for (const line of prepared) {
        const refId = line.priced.refId ?? line.clientRefId ?? '';
        try {
          await line.provider.hold(refId, { orderId, expiresAt: expiresAt.toISOString(), amountFen: line.lineTotalFen });
        } catch {
          throw new ApiException(409, 'HOLD_FAILED');
        }
        held.push({ provider: line.provider, refId, orderId });
      }
      await client.query('COMMIT');
      return { replayed: false, order: view };
    } catch (error) {
      await client.query('ROLLBACK');
      await releaseHeld(held);
      throw error;
    } finally {
      client.release();
    }
  }

  private async cancelPending(
    orderId: string,
    reason: 'user_cancelled' | 'payment_timeout',
    userId: string | null,
  ): Promise<OrderView | null> {
    if (!UUID_RE.test(orderId)) return null;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query<OrderRow>(
        `SELECT id, order_no, buyer_user_id, status, display_status_key, subtotal_fen, discount_fen, total_fen, payable_fen,
                currency, payee_type, expires_at, paid_at, fulfilled_at, cancelled_at, cancel_reason, created_at
         FROM core_commerce."order" WHERE id = $1 FOR UPDATE`,
        [orderId],
      );
      const order = locked.rows[0];
      if (!order) {
        await client.query('ROLLBACK');
        return null;
      }
      if (userId && order.buyer_user_id !== userId) {
        await client.query('ROLLBACK');
        throw new ApiException(403, 'FORBIDDEN');
      }
      if (order.status !== 'pending_payment') {
        await client.query('ROLLBACK');
        if (userId) throw new ApiException(409, 'ORDER_NOT_CANCELLABLE');
        return null;
      }
      const lineRows = await client.query<LineRow>(
        `SELECT id, order_id, line_type, ref_type, ref_id, member_id, title, subtitle, display_status_key, auto_fulfill,
                quantity, unit_price_fen, line_total_fen, amount_fen, refunded_fen, metadata, snapshot
         FROM core_commerce.order_line WHERE order_id = $1`,
        [orderId],
      );
      for (const line of lineRows.rows) {
        const provider = this.extensions.checkoutLine(line.line_type);
        if (!provider) continue;
        try {
          await provider.release(line.ref_id ?? '', { orderId });
        } catch {
          throw new ApiException(409, 'HOLD_FAILED');
        }
      }
      const now = this.clock();
      const display = orderDisplayStatus('cancelled', undefined);
      await client.query(
        `UPDATE core_commerce."order"
         SET status = 'cancelled', display_status_key = $2, cancelled_at = $3, cancel_reason = $4, updated_at = $3
         WHERE id = $1`,
        [orderId, display.key, now, reason],
      );
      await this.events.publish('order.cancelled', { orderId, reason, occurredAt: now.toISOString() }, client);
      await this.audit.append({
        actorType: userId ? 'user' : 'system',
        actorId: userId ?? 'commerce',
        action: 'commerce.order_cancelled',
        targetType: 'order',
        targetId: orderId,
        metadata: { reason },
        client,
      });
      await client.query('COMMIT');
      return presentOrder(
        { ...order, status: 'cancelled', display_status_key: display.key, cancelled_at: now, cancel_reason: reason },
        lineRows.rows,
      );
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async requireReadable(user: AuthenticatedUser, orderId: string): Promise<OrderRow> {
    if (!UUID_RE.test(orderId)) throw new ApiException(404, 'NOT_FOUND');
    const rows = await this.pool.query<OrderRow>(
      `SELECT id, order_no, buyer_user_id, status, display_status_key, subtotal_fen, discount_fen, total_fen, payable_fen,
              currency, payee_type, expires_at, paid_at, fulfilled_at, cancelled_at, cancel_reason, created_at
       FROM core_commerce."order" WHERE id = $1`,
      [orderId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    const staff = user.roles.includes('platform_admin') || user.roles.includes('ops');
    if (row.buyer_user_id !== user.id && !staff) throw new ApiException(403, 'FORBIDDEN');
    return row;
  }

  private async lockOrder(client: PoolClient, orderId: string): Promise<OrderRow | null> {
    const rows = await client.query<OrderRow>(
      `SELECT id, order_no, buyer_user_id, status, display_status_key, subtotal_fen, discount_fen, total_fen, payable_fen,
              currency, payee_type, expires_at, paid_at, fulfilled_at, cancelled_at, cancel_reason, created_at
       FROM core_commerce."order" WHERE id = $1 FOR UPDATE`,
      [orderId],
    );
    return rows.rows[0] ?? null;
  }

  private async lockLines(client: PoolClient, orderId: string): Promise<LineRow[]> {
    const rows = await client.query<LineRow>(
      `SELECT id, order_id, line_type, ref_type, ref_id, member_id, title, subtitle, display_status_key, auto_fulfill,
              quantity, unit_price_fen, line_total_fen, amount_fen, refunded_fen, metadata, snapshot
       FROM core_commerce.order_line WHERE order_id = $1 ORDER BY (snapshot->>'position')::int, id FOR UPDATE`,
      [orderId],
    );
    return rows.rows;
  }

  private async linesFor(orderIds: string[]): Promise<Map<string, LineRow[]>> {
    const map = new Map<string, LineRow[]>();
    if (orderIds.length === 0) return map;
    const rows = await this.pool.query<LineRow>(
      `SELECT id, order_id, line_type, ref_type, ref_id, member_id, title, subtitle, display_status_key, auto_fulfill,
              quantity, unit_price_fen, line_total_fen, amount_fen, refunded_fen, metadata, snapshot,
              (SELECT COALESCE(sum((a->>'amountFen')::int), 0)::int
                 FROM core_commerce.refund AS r, jsonb_array_elements(r.allocations) AS a
                WHERE r.order_id = order_line.order_id AND r.status = 'pending' AND a->>'lineId' = order_line.id::text) AS refund_pending_fen
       FROM core_commerce.order_line
       WHERE order_id = ANY($1::uuid[])
       ORDER BY (snapshot->>'position')::int, id`,
      [orderIds],
    );
    for (const row of rows.rows) {
      const list = map.get(row.order_id) ?? [];
      list.push(row);
      map.set(row.order_id, list);
    }
    return map;
  }

  private async assertAdminMayRefund(orderId: string, lines: LineRow[], slices: { lineId: string; amountFen: number }[]): Promise<void> {
    const left = new Map(lines.map((line) => [line.id, line.amount_fen - line.refunded_fen]));
    for (const slice of slices) left.set(slice.lineId, (left.get(slice.lineId) ?? 0) - slice.amountFen);
    const orderLeftFen = [...left.values()].reduce((sum, value) => sum + value, 0);
    for (const slice of slices) {
      const line = lines.find((item) => item.id === slice.lineId) as LineRow;
      const code = await this.extensions
        .checkoutLine(line.line_type)
        ?.adminRefundBlock?.({ orderId, refId: line.ref_id, lineLeftFen: left.get(line.id) ?? 0, orderLeftFen });
      if (code) throw new ApiException(409, code);
    }
  }

  private async refundableFen(line: LineRow): Promise<number> {
    const remaining = line.amount_fen - line.refunded_fen;
    const provider = this.extensions.checkoutLine(line.line_type);
    if (!provider) return Math.max(0, remaining);
    try {
      const policy = await provider.refundPolicy({
        lineType: line.line_type,
        refId: line.ref_id,
        amountFen: line.amount_fen,
        refundedFen: line.refunded_fen,
        metadata: line.metadata ?? {},
      });
      if (!policy.refundable) return 0;
      const cap = policy.maxFen === undefined ? remaining : Math.min(remaining, policy.maxFen);
      return Math.max(0, cap);
    } catch {
      return Math.max(0, remaining);
    }
  }

  private async readIdempotency(key: string): Promise<Record<string, unknown> | null> {
    const rows = await this.pool.query<{ response_body: Record<string, unknown> }>(
      'SELECT response_body FROM core_commerce.idempotency_record WHERE key = $1',
      [key],
    );
    return rows.rows[0]?.response_body ?? null;
  }

  private async writeIdempotency(client: PoolClient, key: string, requestHash: string, body: unknown): Promise<void> {
    const expiresAt = new Date(this.clock().getTime() + IDEMPOTENCY_TTL_MS);
    await client.query(
      `INSERT INTO core_commerce.idempotency_record (key, request_hash, response_body, expires_at)
       VALUES ($1, $2, $3::jsonb, $4)`,
      [key, requestHash, JSON.stringify(body), expiresAt],
    );
  }

  private async fetchStatement(): Promise<StatementEntry[]> {
    // Only the simulator has a statement to read. The real providers' bill download is not built.
    if (this.env.APP_ENV === 'production' || this.env.PAYMENT_PROVIDER !== 'mock') {
      throw new NotImplementedError('Payment statement download');
    }
    const root = this.env.MOCK_CHINA_URL.replace(/\/$/, '');
    const response = await fetch(`${root}/pay/orders`);
    if (!response.ok) throw new Error(`statement ${response.status}`);
    const body = (await response.json()) as {
      orders?: { prepayId?: string; outTradeNo?: string; amountFen?: number; status?: string; createdAt?: string }[];
      refunds?: { refundId?: string; outTradeNo?: string; amountFen?: number; createdAt?: string }[];
    };
    const entries: StatementEntry[] = [];
    for (const order of body.orders ?? []) {
      if (!order.prepayId || typeof order.amountFen !== 'number') continue;
      if (order.status === 'pending' || order.status === 'cancelled') continue;
      entries.push({
        providerTransactionId: order.prepayId,
        entryType: 'capture',
        amountFen: order.amountFen,
        outTradeNo: order.outTradeNo,
        createdAt: order.createdAt,
      });
    }
    for (const refund of body.refunds ?? []) {
      if (!refund.refundId || typeof refund.amountFen !== 'number') continue;
      entries.push({
        providerTransactionId: refund.refundId,
        entryType: 'refund',
        amountFen: refund.amountFen,
        outTradeNo: refund.outTradeNo,
        createdAt: refund.createdAt,
      });
    }
    return entries;
  }

  private async reservePaymentIntent(
    userId: string,
    orderId: string,
    storageKey: string,
    provider: 'mock' | 'wechatpay' | 'alipay',
  ): Promise<{ replay: boolean; payment: PaymentView; intentId: string; amountFen: number; subject: string; expiresAt: Date }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const order = await this.lockOrder(client, orderId);
      if (!order) throw new ApiException(404, 'NOT_FOUND');
      if (order.buyer_user_id !== userId) throw new ApiException(403, 'FORBIDDEN');
      if (order.status !== 'pending_payment') throw new ApiException(409, 'ORDER_NOT_PAYABLE');
      if (new Date(order.expires_at).getTime() <= this.clock().getTime()) throw new OrderExpiredSignal();
      if (order.payable_fen < 1) throw new ApiException(409, 'ORDER_NOT_PAYABLE');
      const open = await client.query<{ id: string; idempotency_key: string; provider_intent_id: string | null; provider: 'mock' | 'wechatpay' | 'alipay' }>(
        `SELECT id, idempotency_key, provider_intent_id, provider
         FROM core_commerce.payment_intent
         WHERE order_id = $1 AND status = 'requires_action'
         FOR UPDATE`,
        [orderId],
      );
      const existing = open.rows[0];
      if (existing?.idempotency_key === storageKey && existing.provider_intent_id) {
        await client.query('COMMIT');
        return {
          replay: true,
          intentId: existing.id,
          amountFen: order.payable_fen,
          subject: order.order_no,
          expiresAt: new Date(order.expires_at),
          payment: {
            paymentIntentId: existing.id,
            provider: existing.provider,
            status: 'requires_action',
            clientPayload: { prepayId: existing.provider_intent_id, mchId: PLATFORM_MERCHANT_ID },
          },
        };
      }
      if (existing) {
        // Left by a process that died before the provider answered. Nobody ever got anything to pay with.
        const abandoned = await client.query(
          `DELETE FROM core_commerce.payment_intent WHERE id = $1 AND provider_intent_id IS NULL AND created_at <= $2`,
          [existing.id, new Date(this.clock().getTime() - 60_000)],
        );
        if (abandoned.rowCount !== 1) throw new ApiException(409, 'ORDER_NOT_PAYABLE');
      }
      const lines = await this.lockLines(client, orderId);
      const intentId = randomUUID();
      const now = this.clock();
      await client.query(
        `INSERT INTO core_commerce.payment_intent
          (id, order_id, provider, status, provider_intent_id, idempotency_key, amount_fen, created_at, updated_at)
         VALUES ($1, $2, $3, 'requires_action', NULL, $4, $5, $6, $6)`,
        [intentId, orderId, provider, storageKey, order.payable_fen, now],
      );
      await client.query('COMMIT');
      return {
        replay: false,
        intentId,
        amountFen: order.payable_fen,
        subject: (lines[0]?.title || order.order_no).slice(0, 120),
        expiresAt: new Date(order.expires_at),
        payment: {
          paymentIntentId: intentId,
          provider,
          status: 'requires_action',
          clientPayload: { prepayId: '', mchId: PLATFORM_MERCHANT_ID },
        },
      };
    } catch (error) {
      await client.query('ROLLBACK');
      if (error instanceof OrderExpiredSignal) {
        await this.cancelPending(orderId, 'payment_timeout', null);
        throw new ApiException(409, 'ORDER_EXPIRED');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async cancelLocked(client: PoolClient, order: OrderRow, lines: LineRow[], reason: 'payment_timeout' | 'user_cancelled'): Promise<void> {
    for (const line of lines) {
      const provider = this.extensions.checkoutLine(line.line_type);
      if (!provider) continue;
      try {
        await provider.release(line.ref_id ?? '', { orderId: order.id });
      } catch {
        throw new ApiException(409, 'HOLD_FAILED');
      }
    }
    const now = this.clock();
    const display = orderDisplayStatus('cancelled', undefined);
    await client.query(
      `UPDATE core_commerce."order"
       SET status = 'cancelled', display_status_key = $2, cancelled_at = $3, cancel_reason = $4, updated_at = $3
       WHERE id = $1`,
      [order.id, display.key, now, reason],
    );
    await this.events.publish('order.cancelled', { orderId: order.id, reason, occurredAt: now.toISOString() }, client);
  }

  private async recordCaptureRefund(
    client: PoolClient,
    order: OrderRow,
    payment: { id: string },
    prepayId: string,
    amountFen: number,
    now: Date,
  ): Promise<{ orderId: string; paymentIntentId: string; outRefundNo: string; amountFen: number }> {
    const outRefundNo = `auto:${prepayId}`;
    await client.query(
      `UPDATE core_commerce.payment_intent
       SET status = CASE WHEN status = 'succeeded' THEN status ELSE 'cancelled' END,
           provider_intent_id = COALESCE(provider_intent_id, $2),
           updated_at = $3
       WHERE id = $1`,
      [payment.id, prepayId, now],
    );
    await client.query(
      `INSERT INTO core_commerce.payment_ledger
        (id, order_id, payment_intent_id, entry_type, amount_fen, provider_transaction_id, created_at)
       VALUES ($1, $2, $3, 'capture', $4, $5, $6)`,
      [randomUUID(), order.id, payment.id, amountFen, prepayId, now],
    );
    await client.query(
      `INSERT INTO core_commerce.refund
        (id, order_id, amount_fen, reason_code, reason_text, status, out_refund_no, created_by, created_at)
       VALUES ($1, $2, $3, 'duplicate_capture', 'Captured after the order could no longer be confirmed', 'pending', $4, 'system', $5)`,
      [randomUUID(), order.id, amountFen, outRefundNo, now],
    );
    return { orderId: order.id, paymentIntentId: payment.id, outRefundNo, amountFen };
  }

  /** False when the provider has accepted it and the money is still on its way. */
  private async finishAutoRefund(prepayId: string): Promise<boolean> {
    const outRefundNo = `auto:${prepayId}`;
    const existing = await this.pool.query(`SELECT 1 FROM core_commerce.refund WHERE out_refund_no = $1`, [outRefundNo]);
    if ((existing.rowCount ?? 0) === 0) return true;
    if (await this.autoRefundDurable(outRefundNo)) return true;
    const claim = await this.claimPendingRefund('out_refund_no', outRefundNo);
    if (!claim) {
      const durable = await this.waitForAutoRefund(outRefundNo);
      if (durable) return true;
      if ((await this.refundState(outRefundNo)).accepted) return false;
      if (await this.recoverAutoRefund(outRefundNo, prepayId)) return true;
      if (await this.providerCallStarted(outRefundNo)) throw new ApiException(503, 'PAYMENT_PROVIDER_UNAVAILABLE');
      throw new ApiException(500, 'PAYMENT_PROVIDER_ERROR');
    }
    const capture = await this.pool.query<{ payment_intent_id: string }>(
      `SELECT payment_intent_id FROM core_commerce.payment_ledger WHERE provider_transaction_id = $1 AND entry_type = 'capture'`,
      [prepayId],
    );
    const paymentIntentId = capture.rows[0]?.payment_intent_id;
    const amountFen = claim.amount_fen;
    if (!paymentIntentId) {
      await this.releaseAutoRefundClaim(outRefundNo);
      throw new ApiException(500, 'PAYMENT_PROVIDER_ERROR');
    }
    try {
      const providerRefundId = await this.providerRefundOnce({
        outRefundNo,
        outTradeNo: paymentIntentId,
        providerTransactionId: prepayId,
        amountFen,
      });
      await this.persistAutoRefund(outRefundNo, providerRefundId, paymentIntentId, amountFen);
      return true;
    } catch (error) {
      await this.releaseAutoRefundClaim(outRefundNo);
      if (error instanceof ProviderRefundPending) {
        await this.noteRefundAccepted(outRefundNo);
        return false;
      }
      await this.noteRefundFailure(outRefundNo, error);
      if (error instanceof ApiException) throw error;
      throw new ApiException(500, 'PAYMENT_PROVIDER_ERROR');
    }
  }

  private async reserveRefund(
    orderId: string,
    body: { amountFen: number; reasonCode: string; reasonText: string },
    options: RefundOptions,
  ): Promise<ReservedRefund> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const order = await this.lockOrder(client, orderId);
      if (!order) throw new ApiException(404, 'NOT_FOUND');
      const lines = await this.lockLines(client, orderId);
      const named = options.lineId ? lines.find((line) => line.id === options.lineId) : undefined;
      if (options.lineId && !named) throw new ApiException(404, 'NOT_FOUND');
      const only = options.line
        ? lines.filter((line) => line.line_type === options.line?.type && line.ref_id === options.line.refId)
        : named
          ? [named]
          : null;
      const retry = await this.pendingRefund(client, orderId, body.amountFen, options.requestKey, only?.map((line) => line.id));
      if (retry) {
        const otherLine = named && retry.allocations && !retry.allocations.some((slice) => slice.lineId === named.id);
        if (retry.order_id !== orderId || retry.amount_fen !== body.amountFen || otherLine) {
          throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
        }
        if (retry.status === 'succeeded') {
          await client.query('COMMIT');
          return { refundId: retry.id, outRefundNo: retry.out_refund_no, paymentIntentId: '', amountFen: retry.amount_fen, providerRefundId: null, done: true };
        }
        const paymentIntentId = await this.payingIntentId(client, orderId);
        if (!paymentIntentId) throw new ApiException(409, 'ORDER_NOT_REFUNDABLE');
        await client.query('COMMIT');
        return {
          refundId: retry.id,
          outRefundNo: retry.out_refund_no,
          paymentIntentId,
          amountFen: retry.amount_fen,
          providerRefundId: retry.provider_refund_id,
        };
      }
      if (order.status !== 'paid' && order.status !== 'fulfilled' && order.status !== 'partially_refunded') {
        throw new ApiException(409, 'ORDER_NOT_REFUNDABLE');
      }
      const remaining: { lineId: string; remainingFen: number }[] = [];
      for (const line of only ?? lines) {
        remaining.push({ lineId: line.id, remainingFen: await this.refundableFen(line) });
      }
      // Without a named line an admin may only refund what cannot be misread: the one line with money on it, or all of it.
      if (options.admin && !only) {
        const open = lines.filter((line) => line.amount_fen > line.refunded_fen);
        const all = open.reduce((sum, line) => sum + line.amount_fen - line.refunded_fen, 0);
        const refundable = remaining.reduce((sum, item) => sum + item.remainingFen, 0);
        if (open.length > 1 && !(body.amountFen === all && body.amountFen === refundable)) {
          throw new ApiException(409, 'REFUND_LINE_REQUIRED');
        }
      }
      const slices = allocateRefund(remaining, body.amountFen);
      if (!slices) throw new ApiException(409, 'REFUND_AMOUNT_EXCEEDS_REMAINING');
      if (options.admin) await this.assertAdminMayRefund(orderId, lines, slices);
      const paymentIntentId = await this.payingIntentId(client, orderId);
      if (!paymentIntentId) throw new ApiException(409, 'ORDER_NOT_REFUNDABLE');
      const now = this.clock();
      for (const slice of slices) {
        await client.query(`UPDATE core_commerce.order_line SET refunded_fen = refunded_fen + $2 WHERE id = $1`, [slice.lineId, slice.amountFen]);
      }
      const refundId = randomUUID();
      const outRefundNo = randomUUID();
      await client.query(
        `INSERT INTO core_commerce.refund
          (id, order_id, amount_fen, reason_code, reason_text, status, out_refund_no, created_by, created_at, request_key, allocations)
         VALUES ($1, $2, $3, $4, $5, 'pending', $6, 'admin', $7, $8, $9::jsonb)`,
        [refundId, orderId, body.amountFen, body.reasonCode, body.reasonText, outRefundNo, now, options.requestKey ?? null, JSON.stringify(slices)],
      );
      const requester = adminRequester(options.requestKey);
      if (requester) {
        // Recorded with the reservation: the request may fail and never come back.
        await this.audit.append({
          actorType: 'admin',
          actorId: requester,
          action: 'admin.refund_requested',
          targetType: 'order',
          targetId: orderId,
          metadata: { refundId, amountFen: body.amountFen, reasonCode: body.reasonCode },
          client,
        });
      }
      await client.query('COMMIT');
      return { refundId, outRefundNo, paymentIntentId, amountFen: body.amountFen, providerRefundId: null };
    } catch (error) {
      await client.query('ROLLBACK');
      if (isRetryableDbConflict(error)) throw error;
      if (isCheckViolation(error)) throw new ApiException(409, 'REFUND_AMOUNT_EXCEEDS_REMAINING');
      // Two orders cannot share a key; the same order is serialised by its row lock.
      if (isUniqueViolation(error)) throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * The refund this request is a retry of, locked. By key, or without one a keyless refund of the same amount. An admin
   * also never starts a refund beside an unfinished admin one, whatever key the retry carries: the same amount is that
   * refund (and the new key is bound to it), another amount is refused. The caller holds the order lock.
   */
  private async pendingRefund(
    client: PoolClient,
    orderId: string,
    amountFen: number,
    requestKey: string | undefined,
    lineIds: string[] | undefined,
  ): Promise<RefundRow | undefined> {
    // Refunds from before lines were recorded match any line.
    const onLines = `($3::text[] IS NULL OR allocations IS NULL OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(allocations) AS a WHERE a->>'lineId' = ANY($3::text[])))`;
    const select = `SELECT id, order_id, amount_fen, out_refund_no, provider_refund_id, status, allocations FROM core_commerce.refund`;
    if (!requestKey) {
      const keyless = await client.query<RefundRow>(
        `${select} WHERE order_id = $1 AND status = 'pending' AND created_by = 'admin' AND request_key IS NULL AND amount_fen = $2
         AND ${onLines} ORDER BY created_at LIMIT 1 FOR UPDATE`,
        [orderId, amountFen, lineIds ?? null],
      );
      return keyless.rows[0];
    }
    const known = await client.query<RefundRow>(
      `${select} WHERE request_key = $1
          OR id = (SELECT refund_id FROM core_commerce.refund_request_alias WHERE request_key = $1) FOR UPDATE`,
      [requestKey],
    );
    if (known.rows[0] || !adminRequester(requestKey)) return known.rows[0];
    const open = await client.query<RefundRow & { on_lines: boolean }>(
      `SELECT id, order_id, amount_fen, out_refund_no, provider_refund_id, status, ${onLines} AS on_lines
       FROM core_commerce.refund WHERE order_id = $1 AND status = 'pending' AND created_by = 'admin'
          AND (request_key IS NULL OR starts_with(request_key, 'admin:'))
       ORDER BY (amount_fen = $2) DESC, ${onLines} DESC, created_at LIMIT 1 FOR UPDATE`,
      [orderId, amountFen, lineIds ?? null],
    );
    const unfinished = open.rows[0];
    if (!unfinished) return undefined;
    // The category carries the pending amount, which is what has to be asked for again.
    if (unfinished.amount_fen !== amountFen || !unfinished.on_lines) throw new ApiException(409, 'REFUND_IN_PROGRESS', String(unfinished.amount_fen));
    await client.query(`INSERT INTO core_commerce.refund_request_alias (request_key, refund_id) VALUES ($1, $2)`, [
      requestKey,
      unfinished.id,
    ]);
    return unfinished;
  }

  private async completeRefundLedger(
    actorId: string,
    reserved: { refundId: string; outRefundNo: string; paymentIntentId: string; amountFen: number; providerRefundId: string },
  ): Promise<{ refundId: string; orderId: string; amountFen: number; status: OrderStatus; partial: boolean }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const peeked = await client.query<{ order_id: string }>('SELECT order_id FROM core_commerce.refund WHERE id = $1', [reserved.refundId]);
      const orderId = peeked.rows[0]?.order_id;
      if (!orderId) throw new ApiException(404, 'NOT_FOUND');
      await this.lockRefundParents(client, orderId);
      const refund = await client.query<{ order_id: string; reason_code: string; created_by: string; request_key: string | null }>(
        `SELECT order_id, reason_code, created_by, request_key FROM core_commerce.refund WHERE id = $1 FOR UPDATE`,
        [reserved.refundId],
      );
      const row = refund.rows[0];
      if (!row) throw new ApiException(404, 'NOT_FOUND');
      await client.query(
        `UPDATE core_commerce.refund SET provider_refund_id = $2, status = 'succeeded', in_flight = false WHERE id = $1`,
        [reserved.refundId, reserved.providerRefundId],
      );
      const existing = await client.query(`SELECT 1 FROM core_commerce.payment_ledger WHERE provider_transaction_id = $1`, [reserved.providerRefundId]);
      if ((existing.rowCount ?? 0) === 0) {
        await client.query(
          `INSERT INTO core_commerce.payment_ledger
            (id, order_id, payment_intent_id, entry_type, amount_fen, provider_transaction_id, created_at)
           VALUES ($1, $2, $3, 'refund', $4, $5, $6)`,
          [randomUUID(), row.order_id, reserved.paymentIntentId, reserved.amountFen, reserved.providerRefundId, this.clock()],
        );
        const status = await this.syncRefundStatus(client, row.order_id);
        const partial = status === 'partially_refunded';
        if (row.created_by !== 'system') {
          const lines = await client.query<{ lineType: string; refId: string | null; amountFen: number }>(
            `SELECT l.line_type AS "lineType", l.ref_id AS "refId", (a->>'amountFen')::int AS "amountFen"
             FROM core_commerce.refund AS r, jsonb_array_elements(r.allocations) AS a
               JOIN core_commerce.order_line AS l ON l.id = (a->>'lineId')::uuid
             WHERE r.id = $1`,
            [reserved.refundId],
          );
          await this.events.publish(
            'order.refunded',
            {
              orderId: row.order_id,
              refundId: reserved.refundId,
              amountFen: reserved.amountFen,
              partial,
              source: adminRequester(row.request_key ?? undefined) ? 'admin' : 'module',
              lines: lines.rows,
              occurredAt: this.clock().toISOString(),
            },
            client,
          );
          await this.audit.append({
            actorType: 'user',
            actorId: actorId,
            action: 'commerce.refund_created',
            targetType: 'order',
            targetId: row.order_id,
            metadata: { refundId: reserved.refundId, amountFen: reserved.amountFen, reasonCode: row.reason_code, partial },
            client,
          });
        }
      }
      const status = await this.syncRefundStatus(client, row.order_id);
      await client.query('COMMIT');
      return {
        refundId: reserved.refundId,
        orderId: row.order_id,
        amountFen: reserved.amountFen,
        status,
        partial: status === 'partially_refunded',
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async syncRefundStatus(client: PoolClient, orderId: string): Promise<OrderStatus> {
    const order = await this.lockOrder(client, orderId);
    if (!order) throw new ApiException(404, 'NOT_FOUND');
    const backed = await client.query<{ backed: number }>(
      `SELECT COALESCE(SUM(ledger.amount_fen), 0)::int AS backed
       FROM core_commerce.payment_ledger AS ledger
       JOIN core_commerce.refund AS refund
         ON refund.provider_refund_id = ledger.provider_transaction_id
        AND refund.order_id = ledger.order_id
       WHERE ledger.order_id = $1 AND ledger.entry_type = 'refund' AND refund.created_by <> 'system' AND refund.status = 'succeeded'`,
      [orderId],
    );
    const amount = backed.rows[0]?.backed ?? 0;
    const status: OrderStatus = amount >= order.payable_fen && order.payable_fen > 0 ? 'refunded' : amount > 0 ? 'partially_refunded' : order.status === 'fulfilled' ? 'fulfilled' : order.status === 'cancelled' ? 'cancelled' : 'paid';
    const display = orderDisplayStatus(status === 'paid' ? 'paid' : status, undefined);
    await client.query(
      `UPDATE core_commerce."order" SET status = $2, display_status_key = CASE WHEN $2 = 'paid' THEN display_status_key ELSE $3 END, updated_at = $4 WHERE id = $1`,
      [orderId, status, display.key, this.clock()],
    );
    return status;
  }

  private async payingIntentId(client: PoolClient, orderId: string): Promise<string | null> {
    const intent = await client.query<{ id: string }>(
      `SELECT intent.id
       FROM core_commerce.payment_intent AS intent
       JOIN core_commerce.payment_ledger AS ledger
         ON ledger.payment_intent_id = intent.id
        AND ledger.entry_type = 'capture'
       WHERE intent.order_id = $1
         AND intent.status = 'succeeded'
         AND NOT EXISTS (
           SELECT 1 FROM core_commerce.refund AS refund
           WHERE refund.order_id = intent.order_id
             AND refund.created_by = 'system'
             AND refund.out_refund_no = 'auto:' || ledger.provider_transaction_id
         )
       ORDER BY ledger.created_at ASC
       LIMIT 1`,
      [orderId],
    );
    return intent.rows[0]?.id ?? null;
  }

  private async claimPendingRefund(column: 'id' | 'out_refund_no', value: string): Promise<{ amount_fen: number } | null> {
    const claim = await this.pool.query<{ amount_fen: number }>(
      `UPDATE core_commerce.refund
       SET in_flight = true, claimed_at = clock_timestamp()
       WHERE ${column} = $1
         AND status = 'pending'
         AND provider_refund_id IS NULL
         AND (provider_call_started_at IS NULL
           OR ($2::boolean AND provider_call_started_at < clock_timestamp() - interval '2 minutes'))
         AND (in_flight = false OR claimed_at IS NULL OR claimed_at < clock_timestamp() - interval '30 seconds')
       RETURNING amount_fen`,
      [value, this.payments.idempotentRefunds === true],
    );
    return claim.rows[0] ?? null;
  }

  private async originalOrderAmountFen(paymentIntentId: string): Promise<number> {
    const rows = await this.pool.query<{ amount_fen: number }>(
      `SELECT amount_fen FROM core_commerce.payment_intent WHERE id = $1`,
      [paymentIntentId],
    );
    const amount = rows.rows[0]?.amount_fen;
    if (!Number.isInteger(amount) || (amount ?? 0) < 1) throw new ApiException(500, 'PAYMENT_PROVIDER_ERROR');
    return amount;
  }

  private async providerRefundOnce(input: {
    outRefundNo: string;
    outTradeNo: string;
    amountFen: number;
    providerTransactionId?: string;
  }): Promise<string> {
    const known = await this.lookupProviderRefund(input.outRefundNo, input.outTradeNo);
    if (known) return known;
    // Whether an earlier call went through is unknown. Only a provider that de-duplicates may be asked again.
    if (!this.payments.idempotentRefunds && (await this.providerCallStarted(input.outRefundNo))) {
      throw new ApiException(503, 'PAYMENT_PROVIDER_UNAVAILABLE');
    }
    await this.markProviderCallStarted(input.outRefundNo);
    try {
      const refunded = await this.payments.refundPayment({
        outTradeNo: input.outTradeNo,
        outRefundNo: input.outRefundNo,
        providerTransactionId: input.providerTransactionId,
        amountFen: input.amountFen,
        orderAmountFen: await this.originalOrderAmountFen(input.outTradeNo),
        payeeMerchantId: PLATFORM_MERCHANT_ID,
      });
      if (refunded.status === 'pending') throw new ProviderRefundPending();
      return refunded.providerRefundId;
    } catch (error) {
      const recovered = await this.lookupProviderRefund(input.outRefundNo, input.outTradeNo);
      if (recovered) return recovered;
      await this.clearProviderCallStarted(input.outRefundNo);
      throw error;
    }
  }

  private async resumeStartedRefund(
    actorId: string,
    reserved: { refundId: string; outRefundNo: string; paymentIntentId: string; amountFen: number },
  ): Promise<RefundResult | null> {
    if (!(await this.providerCallStarted(reserved.outRefundNo))) return null;
    const state = await this.pool.query<{ in_flight: boolean }>(
      `SELECT in_flight FROM core_commerce.refund WHERE out_refund_no = $1`,
      [reserved.outRefundNo],
    );
    if (state.rows[0]?.in_flight) {
      const durable = await this.waitForAutoRefund(reserved.outRefundNo);
      if (durable) return { ...(await this.loadRefundResult(reserved.refundId, reserved.amountFen)), replayed: true };
    }
    const recovered = await this.lookupProviderRefund(reserved.outRefundNo, reserved.paymentIntentId);
    if (!recovered) throw new ApiException(503, 'PAYMENT_PROVIDER_UNAVAILABLE');
    return this.completeRefundLedger(actorId, { ...reserved, providerRefundId: recovered });
  }

  private async recoverAutoRefund(outRefundNo: string, prepayId: string): Promise<boolean> {
    if (!(await this.providerCallStarted(outRefundNo))) return false;
    const refund = await this.pool.query<{ amount_fen: number }>(
      `SELECT amount_fen FROM core_commerce.refund WHERE out_refund_no = $1`,
      [outRefundNo],
    );
    const amountFen = refund.rows[0]?.amount_fen;
    const capture = await this.pool.query<{ payment_intent_id: string }>(
      `SELECT payment_intent_id FROM core_commerce.payment_ledger WHERE provider_transaction_id = $1 AND entry_type = 'capture'`,
      [prepayId],
    );
    const paymentIntentId = capture.rows[0]?.payment_intent_id;
    if (!amountFen || !paymentIntentId) return false;
    const providerRefundId = await this.lookupProviderRefund(outRefundNo, paymentIntentId);
    if (!providerRefundId) return false;
    await this.persistAutoRefund(outRefundNo, providerRefundId, paymentIntentId, amountFen);
    return true;
  }

  private async markProviderCallStarted(outRefundNo: string): Promise<void> {
    await this.pool.query(
      `UPDATE core_commerce.refund
       SET provider_call_started_at = clock_timestamp()
       WHERE out_refund_no = $1 AND provider_refund_id IS NULL`,
      [outRefundNo],
    );
  }

  private async clearProviderCallStarted(outRefundNo: string): Promise<void> {
    await this.pool.query(
      `UPDATE core_commerce.refund
       SET provider_call_started_at = NULL
       WHERE out_refund_no = $1 AND provider_refund_id IS NULL`,
      [outRefundNo],
    );
  }

  private async providerCallStarted(outRefundNo: string): Promise<boolean> {
    const row = await this.pool.query<{ started: Date | null }>(
      `SELECT provider_call_started_at AS started FROM core_commerce.refund WHERE out_refund_no = $1`,
      [outRefundNo],
    );
    return row.rows[0]?.started != null;
  }

  private async lookupProviderRefund(outRefundNo: string, outTradeNo: string): Promise<string | null> {
    if (!this.payments.lookupRefund) return null;
    const found = await this.payments.lookupRefund({ outRefundNo, outTradeNo });
    return found?.providerRefundId ?? null;
  }

  private async autoRefundDurable(outRefundNo: string): Promise<boolean> {
    const row = await this.pool.query<{ provider_refund_id: string | null }>(
      `SELECT provider_refund_id FROM core_commerce.refund WHERE out_refund_no = $1`,
      [outRefundNo],
    );
    const providerRefundId = row.rows[0]?.provider_refund_id;
    if (!providerRefundId) return false;
    const ledger = await this.pool.query(`SELECT 1 FROM core_commerce.payment_ledger WHERE provider_transaction_id = $1 AND entry_type = 'refund'`, [providerRefundId]);
    return (ledger.rowCount ?? 0) > 0;
  }

  private async waitForAutoRefund(outRefundNo: string): Promise<boolean> {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (await this.autoRefundDurable(outRefundNo)) return true;
      const row = await this.pool.query<{ in_flight: boolean; provider_refund_id: string | null; status: string }>(
        `SELECT in_flight, provider_refund_id, status FROM core_commerce.refund WHERE out_refund_no = $1`,
        [outRefundNo],
      );
      const refund = row.rows[0];
      if (!refund) return false;
      if (refund.status === 'succeeded') return true;
      if (refund.status === 'failed') return false;
      if (!refund.in_flight && !refund.provider_refund_id && refund.status !== 'pending') return false;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return await this.autoRefundDurable(outRefundNo);
  }

  private async releaseAutoRefundClaim(outRefundNo: string): Promise<void> {
    await this.pool.query(
      `UPDATE core_commerce.refund SET in_flight = false WHERE out_refund_no = $1 AND provider_refund_id IS NULL`,
      [outRefundNo],
    );
  }

  private async lockRefundParents(client: PoolClient, orderId: string): Promise<void> {
    const order = await this.lockOrder(client, orderId);
    if (!order) throw new ApiException(404, 'NOT_FOUND');
    await this.lockLines(client, orderId);
  }

  private async persistAutoRefund(outRefundNo: string, providerRefundId: string, paymentIntentId: string, amountFen: number): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const peeked = await client.query<{ order_id: string }>('SELECT order_id FROM core_commerce.refund WHERE out_refund_no = $1', [outRefundNo]);
      const orderId = peeked.rows[0]?.order_id;
      if (!orderId) throw new ApiException(404, 'NOT_FOUND');
      await this.lockRefundParents(client, orderId);
      const refund = await client.query<{ order_id: string }>(`SELECT order_id FROM core_commerce.refund WHERE out_refund_no = $1 FOR UPDATE`, [outRefundNo]);
      if (!refund.rows[0]) throw new ApiException(404, 'NOT_FOUND');
      await client.query(
        `UPDATE core_commerce.refund SET provider_refund_id = $2, status = 'succeeded', in_flight = false WHERE out_refund_no = $1`,
        [outRefundNo, providerRefundId],
      );
      await client.query(
        `INSERT INTO core_commerce.payment_ledger
          (id, order_id, payment_intent_id, entry_type, amount_fen, provider_transaction_id, created_at)
         VALUES ($1, $2, $3, 'refund', $4, $5, $6)
         ON CONFLICT (provider_transaction_id) DO NOTHING`,
        [randomUUID(), orderId, paymentIntentId, amountFen, providerRefundId, this.clock()],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async loadRefundResult(
    refundId: string,
    amountFen: number,
  ): Promise<{ refundId: string; orderId: string; amountFen: number; status: OrderStatus; partial: boolean }> {
    const rows = await this.pool.query<{ order_id: string; status: OrderStatus }>(
      `SELECT refund.order_id, buyer_order.status
       FROM core_commerce.refund AS refund
       JOIN core_commerce."order" AS buyer_order ON buyer_order.id = refund.order_id
       WHERE refund.id = $1`,
      [refundId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    return {
      refundId,
      orderId: row.order_id,
      amountFen,
      status: row.status,
      partial: row.status === 'partially_refunded',
    };
  }
}

/** WeChat hands a payment intent's id back without its dashes. */
function asUuid(value: string): string | null {
  const dashed = value.replace(/^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/i, '$1-$2-$3-$4-$5');
  return UUID_RE.test(dashed) ? dashed.toLowerCase() : null;
}

function requireIdempotencyKey(key: string | undefined): string {
  const value = key?.trim() ?? '';
  if (!UUID_RE.test(value)) throw new ApiException(400, 'IDEMPOTENCY_KEY_REQUIRED');
  return value;
}

function checkPriced(priced: CheckoutPricedLine, quantity: number): { holdTtlSeconds: number; lineTotalFen: number } {
  const ttl = priced.holdTtlSeconds ?? MAX_PAYMENT_WINDOW_SECONDS;
  const metadata = asMetadata(priced.metadata);
  const display = priced.displayStatus;
  if (!Number.isInteger(priced.unitPriceFen) || priced.unitPriceFen < 0) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
  if (!Number.isInteger(ttl) || ttl < 1) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
  if (!priced.title || !display?.key || !display.zh || !display.en) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
  if (typeof priced.autoFulfill !== 'boolean') throw new ApiException(422, 'LINE_PROVIDER_ERROR');
  if (priced.memberId !== null && !UUID_RE.test(priced.memberId ?? '')) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
  if (!metadata) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
  const lineTotalFen = priced.unitPriceFen * quantity;
  if (!Number.isSafeInteger(lineTotalFen)) throw new ApiException(422, 'LINE_PROVIDER_ERROR');
  return { holdTtlSeconds: ttl, lineTotalFen };
}

function asMetadata(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function lineDisplay(row: LineRow): DisplayStatus {
  const display = row.snapshot?.displayStatus;
  if (display?.key && display.zh && display.en) return { key: display.key, zh: display.zh, en: display.en };
  return { key: row.display_status_key, zh: row.display_status_key, en: row.display_status_key };
}

function eventLine(row: LineRow): {
  lineId: string;
  lineType: string;
  refType: string | null;
  refId: string | null;
  memberId: string | null;
  quantity: number;
  amountFen: number;
  metadata: Record<string, unknown>;
} {
  return {
    lineId: row.id,
    lineType: row.line_type,
    refType: row.ref_type,
    refId: row.ref_id,
    memberId: row.member_id,
    quantity: row.quantity,
    amountFen: row.amount_fen,
    metadata: row.metadata ?? {},
  };
}

function presentOrder(order: OrderRow, lines: LineRow[]): OrderView {
  const first = lines[0] ? lineDisplay(lines[0]) : undefined;
  const display = order.status === 'paid' ? orderDisplayStatus('paid', first) : orderDisplayStatus(order.status, undefined);
  return {
    ...baseOrder(order, display),
    lines: lines.map(presentLine),
  };
}

function baseOrder(order: OrderRow, display: DisplayStatus): Omit<OrderView, 'lines'> {
  return {
    id: order.id,
    orderNo: order.order_no,
    status: order.status,
    displayStatus: display,
    subtotalFen: order.subtotal_fen,
    discountFen: order.discount_fen,
    totalFen: order.total_fen,
    payableFen: order.payable_fen,
    currency: 'CNY',
    payeeType: 'platform',
    expiresAt: new Date(order.expires_at).toISOString(),
    paidAt: order.paid_at ? new Date(order.paid_at).toISOString() : null,
    fulfilledAt: order.fulfilled_at ? new Date(order.fulfilled_at).toISOString() : null,
    cancelledAt: order.cancelled_at ? new Date(order.cancelled_at).toISOString() : null,
    cancelReason: order.cancel_reason,
    createdAt: new Date(order.created_at).toISOString(),
  };
}

function presentLine(row: LineRow): OrderView['lines'][number] {
  return {
    id: row.id,
    lineType: row.line_type,
    title: row.title,
    subtitle: row.subtitle,
    quantity: row.quantity,
    unitPriceFen: row.unit_price_fen,
    lineTotalFen: row.line_total_fen,
    amountFen: row.amount_fen,
    refundedFen: row.refunded_fen - (row.refund_pending_fen ?? 0),
    refundPendingFen: row.refund_pending_fen ?? 0,
    displayStatus: lineDisplay(row),
    autoFulfill: row.auto_fulfill,
    refType: row.ref_type,
    refId: row.ref_id,
    memberId: row.member_id,
    metadata: JSON.parse(JSON.stringify(row.metadata ?? {})) as OrderView['lines'][number]['metadata'],
  };
}

function parseWebhook(rawBody: Buffer): {
  provider: string;
  outTradeNo: string;
  amountFen: number;
  description: string;
  prepayId: string;
  status: 'SUCCESS';
} {
  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8')) as unknown;
  } catch {
    throw new ApiException(400, 'VALIDATION_FAILED');
  }
  if (typeof body !== 'object' || body === null) throw new ApiException(400, 'VALIDATION_FAILED');
  const record = body as Record<string, unknown>;
  for (const key of webhookSchemaKeys) {
    if (!(key in record)) throw new ApiException(400, 'VALIDATION_FAILED');
  }
  if (record.provider !== 'wechatpay' && record.provider !== 'alipay') throw new ApiException(400, 'VALIDATION_FAILED');
  if (typeof record.outTradeNo !== 'string' || record.outTradeNo.length === 0) throw new ApiException(400, 'VALIDATION_FAILED');
  if (typeof record.prepayId !== 'string' || record.prepayId.length === 0) throw new ApiException(400, 'VALIDATION_FAILED');
  if (typeof record.description !== 'string') throw new ApiException(400, 'VALIDATION_FAILED');
  if (record.status !== 'SUCCESS') throw new ApiException(400, 'VALIDATION_FAILED');
  if (!Number.isInteger(record.amountFen) || (record.amountFen as number) < 1) throw new ApiException(400, 'VALIDATION_FAILED');
  return {
    provider: record.provider,
    outTradeNo: record.outTradeNo,
    amountFen: record.amountFen as number,
    description: record.description,
    prepayId: record.prepayId,
    status: 'SUCCESS',
  };
}

async function releaseHeld(held: HeldLine[]): Promise<void> {
  for (const item of [...held].reverse()) {
    try {
      await item.provider.release(item.refId, { orderId: item.orderId });
    } catch {
      continue;
    }
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === '23505';
}

function isCheckViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === '23514';
}

function isRetryableDbConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  const code = (error as { code?: string }).code;
  return code === '40P01' || code === '40001';
}

class OrderExpiredSignal extends Error {}

class ProviderRefundPending extends Error {
  constructor() {
    super('the provider has not completed the refund yet');
  }
}
