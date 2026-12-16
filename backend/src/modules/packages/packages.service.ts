import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { attendanceCheckedInSchema } from '../../contracts/events/classes';
import { lessonCheckedInSchema } from '../../contracts/events/coaching';
import { orderPaidSchema } from '../../contracts/events/platform';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { EventBus } from '../../core/kernel/events/event-bus';
import { withRlsRole } from '../../core/kernel/db/rls';
import {
  ExtensionRegistry,
  type CheckoutHoldContext,
  type CheckoutPriceInput,
  type CheckoutPricedLine,
  type PrepaidSessionProvider,
  type PrepaidSessionRequest,
} from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { bullConnection } from '../../core/kernel/redis';
import { ageYears } from '../../core/profiles/age';
import { dateOnly } from '../../core/profiles/profiles.format';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import type { AdjustmentInput, CreateProductInput, PurchaseQuoteInput } from './packages.dto';
import {
  HOLD_TTL_SECONDS,
  LOW_BALANCE_THRESHOLD,
  PACKAGE_ACTIVE,
  addValidity,
  quoteExpired,
  shouldNotifyLow,
} from './packages.policy';
import { withPackagesTransaction } from './packages.tx';
import { keepScheduled } from '../../core/kernel/jobs/keep-scheduled';

const QUEUE = 'packages-jobs';
const STAFF_VIEW = new Set(['owner', 'manager', 'front_desk', 'coach']);
const PRODUCT_EDITORS = new Set(['owner', 'manager']);
const ADJUSTERS = new Set(['owner', 'manager']);
const ROLE = 'mod_packages_rls';
/** How long sessions returned after their package expired stay usable. */
const RESTORE_GRACE_DAYS = 30;

const PRODUCT_SQL = `SELECT id, tenant_id, name, session_count, price_fen, validity_days, applicable_template_ids,
  applicable_lesson_types, sport_id, status::text AS status, created_at
  FROM mod_packages.package_product`;

interface ProductRow {
  id: string;
  tenant_id: string;
  name: string;
  session_count: number;
  price_fen: number;
  validity_days: number;
  applicable_template_ids: string[] | null;
  applicable_lesson_types: string[] | null;
  sport_id: string;
  status: 'active' | 'archived';
  created_at: Date;
}

interface QuoteRow {
  id: string;
  tenant_id: string;
  product_id: string;
  member_id: string;
  buyer_user_id: string;
  previous_member_package_id: string | null;
  session_count: number;
  validity_days: number;
  price_fen: number;
  status: 'open' | 'attached' | 'consumed' | 'released';
  order_id: string | null;
  created_at: Date;
}

interface PackageRow {
  id: string;
  tenant_id: string;
  member_id: string;
  product_id: string;
  buyer_user_id: string;
  order_id: string;
  session_balance: number;
  expires_at: Date;
  status: 'active' | 'expired' | 'depleted';
  previous_member_package_id: string | null;
  low_balance_notified_at: Date | null;
  created_at: Date;
  product_name?: string;
}

interface MemberGate {
  id: string;
  status: string;
  accountId: string | null;
  householdGuardianId: string;
  consentGuardianId: string | null;
  age: number;
}

interface OrderLine {
  lineType: string;
  refId: string | null;
  memberId: string | null;
  metadata: Record<string, unknown>;
}

@Injectable()
export class PackagesService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(PackagesService.name);
  private readonly connection: ConnectionOptions;
  private queue: Queue | undefined;
  private worker: Worker | undefined;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {
    this.connection = bullConnection(env.REDIS_URL);
  }

  onModuleInit(): void {
    this.extensions.registerPrepaidSessions(this.prepaid());
    this.extensions.registerDeskSale({
      lineType: 'package_purchase',
      prepare: (input) => this.prepareDeskSale(input),
    });
    this.events.subscribe({
      id: 'packages.order-paid',
      moduleId: 'packages',
      event: 'order.paid',
      handle: async (payload, _event, client) => {
        await this.onOrderPaid(payload, client as PoolClient);
      },
    });
    this.events.subscribe({
      id: 'packages.attendance-checked-in',
      moduleId: 'packages',
      event: 'attendance.checked_in',
      handle: async (payload, _event, client) => {
        await this.onAttendanceCheckedIn(payload, client as PoolClient);
      },
    });
    this.events.subscribe({
      id: 'packages.lesson-checked-in',
      moduleId: 'packages',
      event: 'lesson.checked_in',
      handle: async (payload, _event, client) => {
        await this.onLessonCheckedIn(payload, client as PoolClient);
      },
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.env.APP_ENV === 'test') return;
    this.queue = new Queue(QUEUE, { connection: this.connection });
    this.queue.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    await keepScheduled(this.queue, 'packages-expire-nightly', { pattern: '30 18 * * *' }, { name: 'expire', data: {} });
    this.worker = new Worker(
      QUEUE,
      async (job) => {
        if (job.name === 'expire') await this.expireDue();
      },
      { connection: this.connection },
    );
    this.worker.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    this.worker.on('failed', (job) => {
      this.logger.error(job?.id ?? 'packages');
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }

  async listProducts(tenantId: string): Promise<{ products: Record<string, unknown>[] }> {
    if (!z.uuid().safeParse(tenantId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    if (!(await this.tenantVerified(tenantId))) throw new ApiException(404, 'TENANT_NOT_FOUND');
    const rows = await this.pool.query<ProductRow>(
      `${PRODUCT_SQL} WHERE tenant_id = $1 AND status = 'active' ORDER BY price_fen, name, id`,
      [tenantId],
    );
    return { products: rows.rows.map((row) => presentProduct(row)) };
  }

  async createProduct(actor: TenantContext, input: CreateProductInput): Promise<Record<string, unknown>> {
    if (!PRODUCT_EDITORS.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    await this.tenancy.assertOperational(actor.tenantId);
    const templates = uniqueIds(input.applicableTemplateIds);
    const lessons = uniqueLessons(input.applicableLessonTypes);
    const id = randomUUID();
    await withPackagesTransaction(this.pool, actor.tenantId, async (client) => {
      const sport = await client.query(`SELECT 1 FROM core_sports.sports WHERE id = $1`, [input.sportId]);
      if ((sport.rowCount ?? 0) === 0) throw new ApiException(404, 'SPORT_NOT_FOUND');
      if (templates) {
        const found = await client.query<{ id: string }>(
          `SELECT id FROM mod_classes.class_template WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
          [actor.tenantId, templates],
        );
        if (found.rows.length !== templates.length) throw new ApiException(400, 'VALIDATION_FAILED');
      }
      await client.query(
        `INSERT INTO mod_packages.package_product
          (id, tenant_id, name, session_count, price_fen, validity_days, applicable_template_ids, applicable_lesson_types, sport_id, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7::uuid[], $8::text[], $9, 'active')`,
        [id, actor.tenantId, input.name, input.sessionCount, input.priceFen, input.validityDays, templates, lessons, input.sportId],
      );
    });
    const created = await this.loadProduct(id);
    if (!created) throw new ApiException(500, 'INTERNAL_ERROR');
    return presentProduct(created);
  }

  async createQuote(buyerUserId: string, input: PurchaseQuoteInput): Promise<Record<string, unknown>> {
    const product = await this.loadProduct(input.productId);
    if (!product || product.status !== 'active' || !(await this.tenantVerified(product.tenant_id))) {
      throw new ApiException(404, 'NOT_FOUND');
    }
    await this.tenancy.assertOperational(product.tenant_id);
    await this.assertReceiver(buyerUserId, input.memberId);
    if (input.previousMemberPackageId) {
      const previous = await this.loadPackage(input.previousMemberPackageId);
      if (!previous || previous.member_id !== input.memberId || previous.tenant_id !== product.tenant_id) {
        throw new ApiException(404, 'NOT_FOUND');
      }
    }
    const id = randomUUID();
    const createdAt = new Date();
    await withPackagesTransaction(this.pool, product.tenant_id, async (client) => {
      await client.query(
        `INSERT INTO mod_packages.package_quote
          (id, tenant_id, product_id, member_id, buyer_user_id, previous_member_package_id,
           session_count, validity_days, price_fen, status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'open', $10)`,
        [
          id,
          product.tenant_id,
          product.id,
          input.memberId,
          buyerUserId,
          input.previousMemberPackageId ?? null,
          product.session_count,
          product.validity_days,
          product.price_fen,
          createdAt,
        ],
      );
    });
    return {
      refId: id,
      productId: product.id,
      memberId: input.memberId,
      tenantId: product.tenant_id,
      sessionCount: product.session_count,
      priceFen: product.price_fen,
      validityDays: product.validity_days,
      previousMemberPackageId: input.previousMemberPackageId ?? null,
      expiresAt: new Date(createdAt.getTime() + HOLD_TTL_SECONDS * 1000).toISOString(),
    };
  }

  /** A counter sale is billed to the member's own account, or to the guardian for a child. */
  private async prepareDeskSale(input: { tenantId: string; productId: string; memberId: string }): Promise<{ refId: string; buyerUserId: string }> {
    const product = await this.loadProduct(input.productId);
    if (!product || product.tenant_id !== input.tenantId || product.status !== 'active') throw new ApiException(404, 'NOT_FOUND');
    const member = await this.loadMember(input.memberId);
    if (!member) throw new ApiException(404, 'MEMBER_NOT_FOUND');
    const buyerUserId = member.accountId ?? member.householdGuardianId;
    const quote = await this.createQuote(buyerUserId, { productId: product.id, memberId: member.id });
    return { refId: quote.refId as string, buyerUserId };
  }

  /**
   * Opening balance from a venue's old records, inside the caller's transaction. `importKey` identifies the
   * old record: the same values again change nothing, different values are refused.
   */
  async importBalance(
    client: PoolClient,
    actor: TenantContext,
    input: { memberId: string; buyerUserId: string; productId: string; sessions: number; expiresAt: Date; importKey: string },
  ): Promise<'created' | 'unchanged' | 'conflict'> {
    if (!ADJUSTERS.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    return withRlsRole(client, ROLE, actor.tenantId, async () => {
      const id = randomUUID();
      const inserted = await client.query(
        `INSERT INTO mod_packages.member_package
          (id, tenant_id, member_id, product_id, buyer_user_id, session_balance, expires_at, status, import_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', $8)
         ON CONFLICT (tenant_id, import_key) WHERE import_key IS NOT NULL DO NOTHING`,
        [id, actor.tenantId, input.memberId, input.productId, input.buyerUserId, input.sessions, input.expiresAt, input.importKey],
      );
      if ((inserted.rowCount ?? 0) === 0) {
        const first = await client.query<{ session_delta: number; expires_at: Date }>(
          `SELECT l.session_delta, mp.expires_at FROM mod_packages.member_package AS mp
           JOIN mod_packages.package_ledger AS l ON l.member_package_id = mp.id AND l.reason_code = 'opening_import'
           WHERE mp.tenant_id = $1 AND mp.import_key = $2`,
          [actor.tenantId, input.importKey],
        );
        const same = first.rows[0]?.session_delta === input.sessions && first.rows[0]?.expires_at.getTime() === input.expiresAt.getTime();
        return same ? 'unchanged' : 'conflict';
      }
      await client.query(
        `INSERT INTO mod_packages.package_ledger
          (id, tenant_id, member_package_id, entry_type, session_delta, reason_code, reason_text, actor_membership_id)
         VALUES ($1, $2, $3, 'adjustment', $4, 'opening_import', 'opening balance import', $5)`,
        [randomUUID(), actor.tenantId, id, input.sessions, actor.membershipId],
      );
      return 'created';
    });
  }

  async listBalances(userId: string, memberId: string, tenantHeader?: string): Promise<{ memberId: string; packages: Record<string, unknown>[] }> {
    if (!z.uuid().safeParse(memberId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    const header = tenantHeader?.trim() ?? '';
    if (header && !z.uuid().safeParse(header).success) throw new ApiException(400, 'VALIDATION_FAILED');
    const member = await this.loadMember(memberId);
    if (!member) throw new ApiException(404, 'MEMBER_NOT_FOUND');
    let tenantId: string | null = null;
    if (header) {
      const actor = await this.tenancy.resolveMembership(userId, header);
      if (actor && STAFF_VIEW.has(actor.role)) tenantId = actor.tenantId;
    }
    if (!tenantId && !canSeeMember(userId, member)) throw new ApiException(403, 'MEMBER_NOT_ELIGIBLE');
    const rows = await this.pool.query<PackageRow>(
      `SELECT mp.id, mp.tenant_id, mp.member_id, mp.product_id, mp.buyer_user_id, mp.order_id, mp.session_balance,
              mp.expires_at, mp.status::text AS status, mp.previous_member_package_id, mp.low_balance_notified_at,
              mp.created_at, p.name AS product_name
       FROM mod_packages.member_package AS mp
       JOIN mod_packages.package_product AS p ON p.id = mp.product_id
       WHERE mp.member_id = $1 AND ($2::uuid IS NULL OR mp.tenant_id = $2)
       ORDER BY mp.expires_at, mp.created_at, mp.id`,
      [memberId, tenantId],
    );
    return { memberId, packages: rows.rows.map((row) => presentPackage(row)) };
  }

  async adjust(actor: TenantContext, memberPackageId: string, input: AdjustmentInput): Promise<Record<string, unknown>> {
    if (!ADJUSTERS.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    if (!z.uuid().safeParse(memberPackageId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    await this.tenancy.assertOperational(actor.tenantId);
    return withPackagesTransaction(this.pool, actor.tenantId, async (client) => {
      const locked = await this.lockPackage(client, memberPackageId, actor.tenantId);
      if (!locked) throw new ApiException(404, 'NOT_FOUND');
      if (locked.status === 'expired' || locked.expires_at.getTime() <= Date.now()) throw new ApiException(409, 'PACKAGE_EXPIRED');
      const next = locked.session_balance + input.sessionDelta;
      if (next < 0) throw new ApiException(409, 'INSUFFICIENT_SESSIONS');
      await client.query(
        `INSERT INTO mod_packages.package_ledger
          (id, tenant_id, member_package_id, entry_type, session_delta, reason_code, reason_text, actor_membership_id)
         VALUES ($1, $2, $3, 'adjustment', $4, $5, $6, $7)`,
        [randomUUID(), locked.tenant_id, locked.id, input.sessionDelta, input.reasonCode, input.reasonText, actor.membershipId],
      );
      const balance = await this.syncBalance(client, locked, 'adjustment');
      await this.audit.append({
        actorType: 'staff',
        actorId: actor.userId,
        action: 'packages.adjusted',
        targetType: 'member_package',
        targetId: locked.id,
        metadata: {
          sessionDelta: input.sessionDelta,
          reasonCode: input.reasonCode,
          reasonText: input.reasonText,
          membershipId: actor.membershipId,
          balanceAfter: balance.balance,
        },
        client,
      });
      return {
        memberPackageId: locked.id,
        sessionBalance: balance.balance,
        sessionDelta: input.sessionDelta,
        status: balance.status,
      };
    });
  }

  async priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    if (input.quantity !== 1 || !input.refId) throw new Error('package line is invalid');
    const quote = await this.loadQuote(input.refId);
    if (!quote || quote.buyer_user_id !== input.buyerUserId || (quote.status !== 'open' && quote.status !== 'attached')) {
      throw new Error('package quote is missing');
    }
    if (quoteExpired(quote.created_at)) throw new Error('package quote expired');
    const product = await this.loadProduct(quote.product_id);
    if (!product || product.status !== 'active' || product.tenant_id !== quote.tenant_id) throw new Error('package product is missing');
    await withPackagesTransaction(this.pool, quote.tenant_id, async (client) => {
      await client.query(
        `UPDATE mod_packages.package_quote
         SET session_count = $2, validity_days = $3, price_fen = $4
         WHERE id = $1 AND tenant_id = $5 AND status IN ('open', 'attached')`,
        [quote.id, product.session_count, product.validity_days, product.price_fen, quote.tenant_id],
      );
    });
    return {
      unitPriceFen: product.price_fen,
      title: product.name,
      subtitle: packageSubtitle(product.session_count, product.validity_days),
      displayStatus: PACKAGE_ACTIVE,
      autoFulfill: true,
      holdTtlSeconds: HOLD_TTL_SECONDS,
      refType: 'member_package',
      refId: quote.id,
      memberId: quote.member_id,
      metadata: {
        productId: product.id,
        tenantId: product.tenant_id,
        memberId: quote.member_id,
        sessionCount: product.session_count,
        validityDays: product.validity_days,
        previousMemberPackageId: quote.previous_member_package_id,
      },
    };
  }

  async holdLine(refId: string, context?: CheckoutHoldContext): Promise<void> {
    if (!context?.orderId) throw new Error('missing hold context');
    const quote = await this.loadQuote(refId);
    if (!quote || quote.status === 'released' || quote.status === 'consumed') throw new Error('package quote is missing');
    if (quoteExpired(quote.created_at)) throw new Error('package quote expired');
    if (quote.order_id && quote.order_id !== context.orderId) throw new Error('package quote is attached');
    if (quote.order_id === context.orderId && quote.status === 'attached') return;
    await withPackagesTransaction(this.pool, quote.tenant_id, async (client) => {
      const updated = await client.query(
        `UPDATE mod_packages.package_quote
         SET status = 'attached', order_id = $2
         WHERE id = $1 AND tenant_id = $3 AND status = 'open'`,
        [quote.id, context.orderId, quote.tenant_id],
      );
      if ((updated.rowCount ?? 0) === 0) {
        const current = await this.loadQuote(quote.id);
        if (current?.order_id !== context.orderId) throw new Error('package quote is attached');
      }
    });
  }

  async confirmLine(refId: string, orderId: string): Promise<void> {
    const quote = await this.loadQuote(refId);
    if (!quote || quote.order_id !== orderId) throw new Error('package quote is missing');
    if (quote.status !== 'attached' && quote.status !== 'consumed') throw new Error('package quote is missing');
  }

  async releaseLine(refId: string): Promise<void> {
    const quote = await this.loadQuote(refId);
    if (!quote || quote.status === 'released' || quote.status === 'consumed') return;
    await withPackagesTransaction(this.pool, quote.tenant_id, async (client) => {
      await client.query(
        `UPDATE mod_packages.package_quote SET status = 'released'
         WHERE id = $1 AND tenant_id = $2 AND status IN ('open', 'attached')`,
        [quote.id, quote.tenant_id],
      );
    });
  }

  /** Sessions paid with a package at booking time: one per slot, from the package that expires first. */
  private prepaid(): PrepaidSessionProvider {
    return {
      available: async (request) => {
        const rows = await this.pool.query<{ best: number }>(
          `SELECT COALESCE(MAX(mp.session_balance), 0)::int AS best ${COVERING_LESSON}`,
          [request.memberId, request.tenantId, request.sportId, request.startsAt],
        );
        return rows.rows[0]?.best ?? 0;
      },
      debit: (client, request) => this.debitBooking(client, request),
      restore: (client, tenantId, bookingId) => this.restoreBooking(client, tenantId, bookingId),
      assertCovers: (client, tenantId, bookingId, startsAt) =>
        withRlsRole(client, ROLE, tenantId, async () => {
          const rows = await client.query<{ expires_at: Date }>(
            `SELECT mp.expires_at FROM mod_packages.package_ledger AS l
             JOIN mod_packages.member_package AS mp ON mp.id = l.member_package_id
             WHERE l.entry_type = 'debit' AND l.ref_check_in_type = 'lesson_booking' AND l.ref_check_in_id = $1`,
            [bookingId],
          );
          const expiresAt = rows.rows[0]?.expires_at;
          if (!expiresAt || expiresAt.getTime() <= startsAt.getTime()) throw new ApiException(409, 'PACKAGE_EXPIRED');
        }),
    };
  }

  private async debitBooking(client: PoolClient, request: PrepaidSessionRequest & { bookingId: string }): Promise<void> {
    await withRlsRole(client, ROLE, request.tenantId, async () => {
      const rows = await client.query<PackageRow>(
        `SELECT mp.id, mp.tenant_id, mp.member_id, mp.product_id, mp.buyer_user_id, mp.order_id, mp.session_balance,
                mp.expires_at, mp.status::text AS status, mp.previous_member_package_id, mp.low_balance_notified_at, mp.created_at
         ${COVERING_LESSON} AND mp.session_balance >= $5
         ORDER BY mp.expires_at, mp.created_at, mp.id
         LIMIT 1
         FOR UPDATE OF mp`,
        [request.memberId, request.tenantId, request.sportId, request.startsAt, request.sessions],
      );
      const chosen = rows.rows[0];
      if (!chosen) throw new ApiException(409, 'INSUFFICIENT_SESSIONS');
      await client.query(
        `INSERT INTO mod_packages.package_ledger
          (id, tenant_id, member_package_id, entry_type, session_delta, ref_check_in_type, ref_check_in_id)
         VALUES ($1, $2, $3, 'debit', $4, 'lesson_booking', $5)`,
        [randomUUID(), chosen.tenant_id, chosen.id, -request.sessions, request.bookingId],
      );
      await this.publishDebit(client, chosen, request.bookingId);
    });
  }

  private async restoreBooking(client: PoolClient, tenantId: string, bookingId: string): Promise<number> {
    return withRlsRole(client, ROLE, tenantId, async () => {
      const debit = await client.query<{ member_package_id: string; session_delta: number }>(
        `SELECT member_package_id, session_delta FROM mod_packages.package_ledger
         WHERE entry_type = 'debit' AND ref_check_in_type = 'lesson_booking' AND ref_check_in_id = $1`,
        [bookingId],
      );
      const taken = debit.rows[0];
      if (!taken) return 0;
      const locked = await this.lockPackage(client, taken.member_package_id, tenantId);
      if (!locked) return 0;
      const sessions = -taken.session_delta;
      const inserted = await client.query(
        `INSERT INTO mod_packages.package_ledger
          (id, tenant_id, member_package_id, entry_type, session_delta, ref_check_in_type, ref_check_in_id)
         VALUES ($1, $2, $3, 'reversal', $4, 'lesson_booking', $5)
         ON CONFLICT (ref_check_in_type, ref_check_in_id) WHERE entry_type = 'reversal' DO NOTHING`,
        [randomUUID(), tenantId, locked.id, sessions, bookingId],
      );
      if ((inserted.rowCount ?? 0) === 0) return 0;
      const now = Date.now();
      if (locked.status === 'expired' || locked.expires_at.getTime() <= now) {
        // Returned sessions must be usable. Only they come back: what expiry already forfeited stays forfeited.
        if (locked.status !== 'expired' && locked.session_balance > 0) {
          await client.query(
            `INSERT INTO mod_packages.package_ledger (id, tenant_id, member_package_id, entry_type, session_delta)
             VALUES ($1, $2, $3, 'expiry', $4)`,
            [randomUUID(), tenantId, locked.id, -locked.session_balance],
          );
        }
        await client.query(`UPDATE mod_packages.member_package SET expires_at = $2 WHERE id = $1`, [
          locked.id,
          new Date(now + RESTORE_GRACE_DAYS * 24 * 60 * 60 * 1000),
        ]);
      }
      await this.syncBalance(client, locked, 'adjustment');
      return sessions;
    });
  }

  private async publishDebit(client: PoolClient, chosen: PackageRow, checkInId: string): Promise<void> {
    const balance = await this.syncBalance(client, chosen, 'debit');
    await this.events.publish(
      'package.debited',
      { memberPackageId: chosen.id, attendanceId: checkInId, balanceAfter: balance.balance },
      client,
    );
    if (!balance.notify) return;
    await this.events.publish(
      'package.balance_low',
      {
        memberPackageId: chosen.id,
        memberId: chosen.member_id,
        tenantId: chosen.tenant_id,
        balance: balance.balance,
        threshold: LOW_BALANCE_THRESHOLD,
      },
      client,
    );
  }

  async expireDue(now = new Date()): Promise<number> {
    const tenants = await this.pool.query<{ tenant_id: string }>(
      `SELECT DISTINCT tenant_id FROM mod_packages.member_package
       WHERE status = 'active' AND session_balance > 0 AND expires_at <= $1`,
      [now],
    );
    let count = 0;
    for (const tenant of tenants.rows) {
      count += await withPackagesTransaction(this.pool, tenant.tenant_id, async (client) => {
        const due = await client.query<PackageRow>(
          `SELECT id, tenant_id, member_id, product_id, buyer_user_id, order_id, session_balance, expires_at,
                  status::text AS status, previous_member_package_id, low_balance_notified_at, created_at
           FROM mod_packages.member_package
           WHERE tenant_id = $1 AND status = 'active' AND session_balance > 0 AND expires_at <= $2
           ORDER BY expires_at, id
           FOR UPDATE`,
          [tenant.tenant_id, now],
        );
        let expired = 0;
        for (const row of due.rows) {
          const forfeited = row.session_balance;
          if (forfeited <= 0) continue;
          await client.query(
            `INSERT INTO mod_packages.package_ledger
              (id, tenant_id, member_package_id, entry_type, session_delta)
             VALUES ($1, $2, $3, 'expiry', $4)`,
            [randomUUID(), row.tenant_id, row.id, -forfeited],
          );
          const balance = await ledgerSum(client, row.id);
          const updated = await client.query(
            `UPDATE mod_packages.member_package
             SET session_balance = $2, status = 'expired'
             WHERE id = $1 AND status = 'active'`,
            [row.id, balance],
          );
          if ((updated.rowCount ?? 0) === 0) continue;
          await this.events.publish(
            'package.expired',
            {
              memberPackageId: row.id,
              memberId: row.member_id,
              tenantId: row.tenant_id,
              forfeitedSessions: forfeited,
            },
            client,
          );
          expired += 1;
        }
        return expired;
      });
    }
    return count;
  }

  private async onOrderPaid(payload: unknown, client: PoolClient): Promise<void> {
    const event = orderPaidSchema.parse(payload);
    for (const line of event.lines) {
      if (line.lineType !== 'package_purchase') continue;
      await this.creditPaid(client, event.orderId, event.buyerUserId, event.paidAt, line);
    }
  }

  private async onAttendanceCheckedIn(payload: unknown, client: PoolClient): Promise<void> {
    const event = attendanceCheckedInSchema.parse(payload);
    await setTenant(client, event.tenantId);
    // A make-up is paid like the class that was missed, so it uses that class's package coverage.
    const session = await client.query<{ template_id: string; tenant_id: string }>(
      `SELECT COALESCE(missed.template_id, s.template_id) AS template_id, s.tenant_id
       FROM mod_classes.class_session AS s
       LEFT JOIN mod_classes.enrollment AS e ON e.session_id = s.id AND e.member_id = $2
       LEFT JOIN mod_classes.enrollment AS missed_e ON missed_e.id = e.makeup_for_enrollment_id
       LEFT JOIN mod_classes.class_session AS missed ON missed.id = missed_e.session_id
       WHERE s.id = $1`,
      [event.sessionId, event.memberId],
    );
    const row = session.rows[0];
    if (!row || row.tenant_id !== event.tenantId) return;
    await this.debit(client, {
      tenantId: event.tenantId,
      memberId: event.memberId,
      checkInType: 'class_attendance',
      checkInId: event.attendanceId,
      templateId: row.template_id,
      privateLesson: false,
    });
  }

  private async onLessonCheckedIn(payload: unknown, client: PoolClient): Promise<void> {
    const event = lessonCheckedInSchema.parse(payload);
    await setTenant(client, event.tenantId);
    const booking = await client.query<{ lesson_type: string; member_id: string | null; tenant_id: string; channel: string }>(
      `SELECT lesson_type::text AS lesson_type, member_id, tenant_id, channel
       FROM mod_coaching.lesson_booking WHERE id = $1`,
      [event.lessonBookingId],
    );
    const row = booking.rows[0];
    if (!row || row.tenant_id !== event.tenantId || row.lesson_type !== 'private' || !row.member_id) return;
    // An app booking was secured when it was made (money, card or package session), so check-in takes nothing more.
    if (row.channel === 'app') return;
    await this.debit(client, {
      tenantId: event.tenantId,
      memberId: row.member_id,
      checkInType: 'lesson_booking',
      checkInId: event.lessonBookingId,
      templateId: null,
      privateLesson: true,
    });
  }

  private async creditPaid(client: PoolClient, orderId: string, buyerUserId: string | null, paidAtRaw: string, line: OrderLine): Promise<void> {
    if (!line.refId || !z.uuid().safeParse(line.refId).success) throw new Error('package quote is missing');
    const tenantHint = typeof line.metadata.tenantId === 'string' ? line.metadata.tenantId : null;
    if (tenantHint) await setTenant(client, tenantHint);
    const quote = await this.loadQuote(line.refId, client);
    if (!quote) throw new Error('package quote is missing');
    await setTenant(client, quote.tenant_id);
    if (quote.buyer_user_id !== buyerUserId || line.memberId !== quote.member_id) throw new Error('package member mismatch');
    const paidAt = new Date(paidAtRaw);
    const expiresAt = addValidity(paidAt, quote.validity_days);
    const inserted = await client.query(
      `INSERT INTO mod_packages.member_package
        (id, tenant_id, member_id, product_id, buyer_user_id, order_id, session_balance, expires_at, status, previous_member_package_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9)
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [
        quote.id,
        quote.tenant_id,
        quote.member_id,
        quote.product_id,
        quote.buyer_user_id,
        orderId,
        quote.session_count,
        expiresAt,
        quote.previous_member_package_id,
      ],
    );
    await client.query(
      `UPDATE mod_packages.package_quote SET status = 'consumed', order_id = COALESCE(order_id, $2)
       WHERE id = $1 AND tenant_id = $3`,
      [quote.id, orderId, quote.tenant_id],
    );
    if ((inserted.rowCount ?? 0) === 0) return;
    await client.query(
      `INSERT INTO mod_packages.package_ledger
        (id, tenant_id, member_package_id, entry_type, session_delta, ref_order_id)
       VALUES ($1, $2, $3, 'credit', $4, $5)`,
      [randomUUID(), quote.tenant_id, quote.id, quote.session_count, orderId],
    );
    const balance = await ledgerSum(client, quote.id);
    await client.query(`UPDATE mod_packages.member_package SET session_balance = $2 WHERE id = $1 AND tenant_id = $3`, [
      quote.id,
      balance,
      quote.tenant_id,
    ]);
    await this.events.publish(
      'package.purchased',
      {
        memberPackageId: quote.id,
        memberId: quote.member_id,
        tenantId: quote.tenant_id,
        sessionCount: quote.session_count,
        expiresAt: expiresAt.toISOString(),
      },
      client,
    );
  }

  private async debit(
    client: PoolClient,
    input: {
      tenantId: string;
      memberId: string;
      checkInType: 'class_attendance' | 'lesson_booking';
      checkInId: string;
      templateId: string | null;
      privateLesson: boolean;
    },
  ): Promise<void> {
    await setTenant(client, input.tenantId);
    const existing = await client.query(
      `SELECT 1 FROM mod_packages.package_ledger
       WHERE entry_type = 'debit' AND ref_check_in_type = $1 AND ref_check_in_id = $2`,
      [input.checkInType, input.checkInId],
    );
    if ((existing.rowCount ?? 0) > 0) return;
    const coverage = input.templateId ? 'template' : input.privateLesson ? 'private' : null;
    if (!coverage) return;
    const rows = await client.query<PackageRow>(
      `SELECT mp.id, mp.tenant_id, mp.member_id, mp.product_id, mp.buyer_user_id, mp.order_id, mp.session_balance,
              mp.expires_at, mp.status::text AS status, mp.previous_member_package_id, mp.low_balance_notified_at, mp.created_at
       FROM mod_packages.member_package AS mp
       JOIN mod_packages.package_product AS p ON p.id = mp.product_id
       WHERE mp.member_id = $1
         AND mp.tenant_id = $2
         AND mp.status = 'active'
         AND mp.expires_at > now()
         AND mp.session_balance > 0
         AND (
           ($3::text = 'template' AND $4::uuid = ANY(p.applicable_template_ids))
           OR ($3::text = 'private' AND 'private' = ANY(p.applicable_lesson_types))
         )
       ORDER BY mp.expires_at, mp.created_at, mp.id
       FOR UPDATE OF mp`,
      [input.memberId, input.tenantId, coverage, input.templateId],
    );
    const chosen = rows.rows[0];
    if (!chosen) return;
    const inserted = await client.query(
      `INSERT INTO mod_packages.package_ledger
        (id, tenant_id, member_package_id, entry_type, session_delta, ref_check_in_type, ref_check_in_id)
       VALUES ($1, $2, $3, 'debit', -1, $4, $5)
       ON CONFLICT (ref_check_in_type, ref_check_in_id) WHERE entry_type = 'debit' DO NOTHING
       RETURNING id`,
      [randomUUID(), chosen.tenant_id, chosen.id, input.checkInType, input.checkInId],
    );
    if ((inserted.rowCount ?? 0) === 0) return;
    await this.publishDebit(client, chosen, input.checkInId);
  }

  private async syncBalance(
    client: PoolClient,
    locked: PackageRow,
    entryType: 'debit' | 'adjustment',
  ): Promise<{ balance: number; status: 'active' | 'expired' | 'depleted'; notify: boolean }> {
    const balance = await ledgerSum(client, locked.id);
    if (balance < 0) throw new ApiException(409, 'INSUFFICIENT_SESSIONS');
    const status = balance === 0 ? 'depleted' : 'active';
    const notify = entryType === 'debit' && shouldNotifyLow(balance, locked.low_balance_notified_at);
    const notifiedAt = balance > LOW_BALANCE_THRESHOLD ? null : notify ? new Date() : locked.low_balance_notified_at;
    await client.query(
      `UPDATE mod_packages.member_package
       SET session_balance = $2, status = $3::mod_packages.package_status, low_balance_notified_at = $4
       WHERE id = $1`,
      [locked.id, balance, status, notifiedAt],
    );
    return { balance, status, notify };
  }

  private async assertReceiver(buyerUserId: string, memberId: string): Promise<void> {
    const member = await this.loadMember(memberId);
    if (!member) throw new ApiException(404, 'MEMBER_NOT_FOUND');
    if (member.status !== 'active') throw new ApiException(409, 'MEMBER_NOT_ACTIVE');
    if (!canSeeMember(buyerUserId, member)) throw new ApiException(403, 'MEMBER_NOT_ELIGIBLE');
    if (member.age < 14 && !member.consentGuardianId) throw new ApiException(403, 'MEMBER_NOT_ELIGIBLE');
  }

  private async tenantVerified(tenantId: string): Promise<boolean> {
    const rows = await this.pool.query<{ status: string }>(`SELECT status::text AS status FROM core_tenancy.merchant WHERE id = $1`, [
      tenantId,
    ]);
    return rows.rows[0]?.status === 'verified';
  }

  private async loadProduct(id: string): Promise<ProductRow | null> {
    const rows = await this.pool.query<ProductRow>(`${PRODUCT_SQL} WHERE id = $1`, [id]);
    return rows.rows[0] ?? null;
  }

  private async loadQuote(id: string, client?: PoolClient): Promise<QuoteRow | null> {
    const executor = client ?? this.pool;
    const rows = await executor.query<QuoteRow>(
      `SELECT id, tenant_id, product_id, member_id, buyer_user_id, previous_member_package_id, session_count,
              validity_days, price_fen, status::text AS status, order_id, created_at
       FROM mod_packages.package_quote WHERE id = $1`,
      [id],
    );
    return rows.rows[0] ?? null;
  }

  private async loadPackage(id: string): Promise<PackageRow | null> {
    const rows = await this.pool.query<PackageRow>(
      `SELECT id, tenant_id, member_id, product_id, buyer_user_id, order_id, session_balance, expires_at,
              status::text AS status, previous_member_package_id, low_balance_notified_at, created_at
       FROM mod_packages.member_package WHERE id = $1`,
      [id],
    );
    return rows.rows[0] ?? null;
  }

  private async lockPackage(client: PoolClient, id: string, tenantId: string): Promise<PackageRow | null> {
    const rows = await client.query<PackageRow>(
      `SELECT id, tenant_id, member_id, product_id, buyer_user_id, order_id, session_balance, expires_at,
              status::text AS status, previous_member_package_id, low_balance_notified_at, created_at
       FROM mod_packages.member_package
       WHERE id = $1 AND tenant_id = $2
       FOR UPDATE`,
      [id, tenantId],
    );
    return rows.rows[0] ?? null;
  }

  private async loadMember(memberId: string): Promise<MemberGate | null> {
    const rows = await this.pool.query<{
      id: string;
      status: string;
      account_id: string | null;
      guardian_id: string;
      consent_guardian_id: string | null;
      date_of_birth: Date | string;
    }>(
      `SELECT m.id, m.status::text AS status, m.account_id, m.date_of_birth,
              h.primary_guardian_account_id AS guardian_id,
              c.guardian_user_id AS consent_guardian_id
       FROM core_profiles.members AS m
       JOIN core_profiles.households AS h ON h.id = m.household_id
       LEFT JOIN core_consent.guardian_child_consents AS c ON c.child_member_id = m.id
       WHERE m.id = $1`,
      [memberId],
    );
    const row = rows.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      status: row.status,
      accountId: row.account_id,
      householdGuardianId: row.guardian_id,
      consentGuardianId: row.consent_guardian_id,
      age: ageYears(dateOnly(row.date_of_birth)),
    };
  }
}

const COVERING_LESSON = `FROM mod_packages.member_package AS mp
  JOIN mod_packages.package_product AS p ON p.id = mp.product_id
  WHERE mp.member_id = $1 AND mp.tenant_id = $2 AND p.sport_id = $3 AND mp.status = 'active'
    AND mp.expires_at > $4 AND mp.expires_at > now() AND 'private' = ANY(p.applicable_lesson_types)`;

async function ledgerSum(client: PoolClient, memberPackageId: string): Promise<number> {
  const rows = await client.query<{ balance: number }>(
    `SELECT COALESCE(SUM(session_delta), 0)::int AS balance
     FROM mod_packages.package_ledger WHERE member_package_id = $1`,
    [memberPackageId],
  );
  return Number(rows.rows[0]?.balance ?? 0);
}

async function setTenant(client: PoolClient, tenantId: string): Promise<void> {
  await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
}

function canSeeMember(userId: string, member: MemberGate): boolean {
  return member.accountId === userId || member.householdGuardianId === userId;
}

function uniqueIds(values: string[] | null | undefined): string[] | null {
  if (!values || values.length === 0) return null;
  return [...new Set(values)];
}

function uniqueLessons(values: readonly string[] | null | undefined): string[] | null {
  if (!values || values.length === 0) return null;
  const lessons = [...new Set(values.filter((value) => value === 'private'))];
  return lessons.length > 0 ? lessons : null;
}

function packageSubtitle(sessionCount: number, validityDays: number): string {
  return `${sessionCount} 节 · ${validityDays} 天`;
}

function presentProduct(row: ProductRow): Record<string, unknown> {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    sessionCount: row.session_count,
    priceFen: row.price_fen,
    validityDays: row.validity_days,
    applicableTemplateIds: row.applicable_template_ids,
    applicableLessonTypes: row.applicable_lesson_types,
    sportId: row.sport_id,
    status: row.status,
    createdAt: row.created_at.toISOString(),
  };
}

function presentPackage(row: PackageRow): Record<string, unknown> {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    productId: row.product_id,
    name: row.product_name ?? null,
    sessionBalance: row.session_balance,
    expiresAt: row.expires_at.toISOString(),
    status: row.status,
    previousMemberPackageId: row.previous_member_package_id,
    lowBalanceNotifiedAt: row.low_balance_notified_at ? row.low_balance_notified_at.toISOString() : null,
  };
}
