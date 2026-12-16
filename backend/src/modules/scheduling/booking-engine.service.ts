import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { isOnItsWay } from '../../core/commerce/commerce.refund-state';
import { CommerceService } from '../../core/commerce/commerce.service';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withRlsRole } from '../../core/kernel/db/rls';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry, type PrepaidSessionProvider, type StoredValueProvider } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { BookingRulesService } from './booking-rules.service';
import {
  consequences,
  destinationOf,
  freeCancelUntil,
  isFreeToCancel,
  NOTHING,
  securedValue,
  type BookingRefType,
  type BookingRules,
  type PayMethod,
  type PrepaidMethod,
  type Value,
} from './booking-terms';
import { SchedulingService } from './scheduling.service';

const MANAGE_ROLES = new Set(['owner', 'manager', 'front_desk']);
const SYSTEM_ACTOR = 'commerce-retry';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BookingRecord {
  id: string;
  tenantId: string;
  locationId: string;
  buyerUserId: string | null;
  memberId: string | null;
  orderId: string | null;
  status: 'draft' | 'confirmed' | 'cancelled' | 'checked_in';
  slotIds: string[];
  payMethod: PayMethod;
  channel: 'app' | 'desk';
  cancelCutoffHours: number;
  startAt: Date;
  endAt: Date;
  totalFen: number;
  refundAuthorized: boolean;
  forfeitedAt: Date | null;
  waivedAt: Date | null;
  requestHash: string | null;
  /** Who paid, when the booking has since passed to somebody else. */
  payerUserId?: string | null;
}

export interface SlotState {
  id: string;
  status: string;
  bookingRefId: string | null;
}

export interface BookingQuote {
  tenantId: string;
  locationId: string;
  sportId: string;
  slotIds: string[];
  slots: SlotState[];
  startAt: Date;
  endAt: Date;
  totalFen: number;
}

export interface NewBooking {
  id: string;
  userId: string;
  memberId: string | null;
  payMethod: PrepaidMethod;
  cancelCutoffHours: number;
  idempotencyKey: string;
  requestHash: string;
}

/** What the shared engine needs from court booking or coaching. Column names are the same in both tables. */
export interface BookingKind<Q extends BookingQuote = BookingQuote> {
  readonly refType: BookingRefType;
  readonly rlsRole: string;
  readonly table: string;
  readonly refundOrderLineType: string;
  readonly payMethods: readonly PrepaidMethod[];
  /** Whether cancelling a front-desk booking returns the order money, as it did before booking options. */
  readonly deskRefundsOrder: boolean;
  readonly deskCutoffApplies: boolean;
  readonly staffCancelRoles: ReadonlySet<string>;
  readonly sameLengthKeepsPrice: boolean;
  load(id: string): Promise<BookingRecord | null>;
  quoteMove(booking: BookingRecord, slotIds: string[]): Promise<Q>;
  insert(client: PoolClient, quote: Q, booking: NewBooking): Promise<void>;
  applyMove(client: PoolClient, booking: BookingRecord, quote: Q, totalFen: number): Promise<void>;
  markCancelled(client: PoolClient, bookingId: string, reason: string): Promise<void>;
  /** Keep the cancel reason before an order refund, whose event may finish the cancel first. */
  noteReason(client: PoolClient, bookingId: string, reason: string): Promise<void>;
  publishConfirmed(client: PoolClient, booking: BookingRecord): Promise<void>;
  publishChanged(client: PoolClient, before: BookingRecord, after: BookingRecord, changedBy: 'member' | 'staff'): Promise<void>;
  publishCancelled(client: PoolClient, booking: BookingRecord, info: { reason: string; forfeited: boolean; refundRequested: boolean }): Promise<void>;
  cancelReason(staff: boolean, free: boolean): string;
  /** Refuse a move, inside the transaction that holds the booking row lock. */
  assertMovable?(client: PoolClient, bookingId: string): Promise<void>;
  /** An error code when the owner may not forfeit this booking. Asked again under the booking row lock. */
  forfeitBlocker?(db: Pool | PoolClient, bookingId: string): Promise<'BOOKING_HAS_JOINERS' | null>;
  /** A forfeit was forgiven, inside the waiving transaction. */
  waived?(client: PoolClient, booking: BookingRecord): Promise<void>;
  /** What the order line shows after a move. */
  lineText(quote: Q): { subtitle: string; metadata: Record<string, unknown> };
}

export const BOOKING_COLUMNS = `id, tenant_id AS "tenantId", location_id AS "locationId", buyer_user_id AS "buyerUserId",
  order_id AS "orderId", status::text AS status, slot_ids AS "slotIds", pay_method AS "payMethod", channel,
  cancel_cutoff_hours AS "cancelCutoffHours", start_at AS "startAt", end_at AS "endAt", total_fen AS "totalFen",
  refund_authorized AS "refundAuthorized", forfeited_at AS "forfeitedAt", waived_at AS "waivedAt", request_hash AS "requestHash"`;

@Injectable()
export class BookingEngine {
  private readonly logger = new Logger(BookingEngine.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(CommerceService) private readonly commerce: CommerceService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(SchedulingService) private readonly scheduling: SchedulingService,
    @Inject(BookingRulesService) private readonly rules: BookingRulesService,
  ) {}

  /** The server quote shown before booking: price, usable methods and exactly what flaking would cost. */
  async terms(input: {
    kind: BookingKind;
    userId: string;
    quote: BookingQuote;
    memberId?: string;
    methods: readonly PayMethod[];
  }): Promise<Record<string, unknown>> {
    const { quote } = input;
    const rules = await this.rules.rulesFor(quote.tenantId, quote.locationId);
    const slotCount = quote.slotIds.length;
    const payMethods: Record<string, unknown>[] = [];
    for (const payMethod of input.methods) {
      const extra: Record<string, unknown> = { available: true };
      if (payMethod === 'member_card') {
        const card = this.extensions.storedValue();
        if (!card) continue;
        const balanceFen = await card.balanceFen(quote.tenantId, input.userId);
        extra.balanceFen = balanceFen;
        extra.available = balanceFen >= quote.totalFen;
      }
      if (payMethod === 'package') {
        const packages = this.extensions.prepaidSessions();
        if (!packages) continue;
        const sessions = input.memberId
          ? await packages.available({ tenantId: quote.tenantId, memberId: input.memberId, sportId: quote.sportId, startsAt: quote.startAt, sessions: slotCount })
          : 0;
        extra.sessionsAvailable = sessions;
        extra.available = sessions >= slotCount;
      }
      payMethods.push({ payMethod, ...extra, ...consequences(payMethod, quote.totalFen, slotCount) });
    }
    return {
      totalFen: quote.totalFen,
      startAt: quote.startAt.toISOString(),
      endAt: quote.endAt.toISOString(),
      cancelCutoffHours: rules.cancelCutoffHours,
      freeCancelUntil: freeCancelUntil(quote.startAt, rules.cancelCutoffHours).toISOString(),
      freeCancelStillOpen: isFreeToCancel(new Date(), quote.startAt, rules.cancelCutoffHours),
      blockedReason: await this.rules.blockReason({ tenantId: quote.tenantId, locationId: quote.locationId, userId: input.userId, startAt: quote.startAt }),
      noShowPolicy: {
        currentStrikes: await this.rules.strikes(quote.tenantId, input.userId),
        threshold: rules.noShowThreshold,
        suspensionDays: rules.suspensionDays,
      },
      payMethods,
    };
  }

  /** Book with a member card or a package: slot, charge and booking commit together or not at all. */
  async createPrepaid<Q extends BookingQuote>(
    kind: BookingKind<Q>,
    input: {
      userId: string;
      idempotencyKey: string;
      payMethod: PrepaidMethod;
      memberId: string | null;
      expectedTotalFen?: number;
      request: unknown;
      quote: () => Promise<Q>;
    },
  ): Promise<string> {
    const key = input.idempotencyKey.trim().toLowerCase();
    if (!UUID_RE.test(key)) throw new ApiException(400, 'IDEMPOTENCY_KEY_REQUIRED');
    if (!kind.payMethods.includes(input.payMethod)) throw new ApiException(400, 'PAY_METHOD_NOT_ALLOWED');
    const requestHash = createHash('sha256').update(JSON.stringify(input.request)).digest('hex');
    return this.rules.withBookerLock(input.userId, async () => {
      const existing = await this.pool.query<{ id: string; request_hash: string }>(
        `SELECT id, request_hash FROM ${kind.table} WHERE buyer_user_id = $1 AND idempotency_key = $2`,
        [input.userId, key],
      );
      const found = existing.rows[0];
      if (found) {
        if (found.request_hash !== requestHash) throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
        return found.id;
      }
      await this.limits.hit(`booking:prepaid:${input.userId}`, 30, 60 * 60 * 1000, 'RATE_LIMITED');
      const quote = await input.quote();
      await this.tenancy.assertOperational(quote.tenantId);
      if (quote.slots.some((slot) => slot.status !== 'free')) throw new ApiException(409, 'SLOT_UNAVAILABLE');
      if (quote.startAt.getTime() <= Date.now()) throw new ApiException(409, 'BOOKING_IN_PAST');
      const rules: BookingRules = await this.rules.assertAppBooking({
        tenantId: quote.tenantId,
        locationId: quote.locationId,
        userId: input.userId,
        startAt: quote.startAt,
      });
      if (input.expectedTotalFen !== undefined && input.expectedTotalFen !== quote.totalFen) throw new ApiException(409, 'PRICE_CHANGED');
      const provider = this.provider(input.payMethod);
      if (input.payMethod === 'package' && !input.memberId) throw new ApiException(400, 'VALIDATION_FAILED');
      const id = randomUUID();
      await withTransaction(this.pool, async (client) => {
        await withRlsRole(client, kind.rlsRole, quote.tenantId, () =>
          kind.insert(client, quote, {
            id,
            userId: input.userId,
            memberId: input.memberId,
            payMethod: input.payMethod,
            cancelCutoffHours: rules.cancelCutoffHours,
            idempotencyKey: key,
            requestHash,
          }),
        );
        await this.scheduling.bookSlots(client, quote.tenantId, quote.slotIds, { type: kind.refType, id });
        if (input.payMethod === 'member_card') {
          if (quote.totalFen > 0) {
            await (provider as StoredValueProvider).charge(
              client,
              { tenantId: quote.tenantId, userId: input.userId, refType: kind.refType, refId: id },
              quote.totalFen,
            );
          }
        } else {
          await (provider as PrepaidSessionProvider).debit(client, {
            tenantId: quote.tenantId,
            memberId: input.memberId as string,
            sportId: quote.sportId,
            startsAt: quote.startAt,
            sessions: quote.slotIds.length,
            bookingId: id,
          });
        }
        const record: BookingRecord = {
          id,
          tenantId: quote.tenantId,
          locationId: quote.locationId,
          buyerUserId: input.userId,
          memberId: input.memberId,
          orderId: null,
          status: 'confirmed',
          slotIds: quote.slotIds,
          payMethod: input.payMethod,
          channel: 'app',
          cancelCutoffHours: rules.cancelCutoffHours,
          startAt: quote.startAt,
          endAt: quote.endAt,
          totalFen: quote.totalFen,
          refundAuthorized: false,
          forfeitedAt: null,
          waivedAt: null,
          requestHash,
        };
        await withRlsRole(client, kind.rlsRole, quote.tenantId, () => kind.publishConfirmed(client, record));
      });
      return id;
    });
  }

  async cancellationQuote(kind: BookingKind, userId: string, bookingId: string, staff: TenantContext | null): Promise<Record<string, unknown>> {
    const booking = await this.requireBooking(kind, userId, bookingId, staff, kind.staffCancelRoles);
    const plan = this.plan(kind, booking, staff !== null, new Date());
    const value = await this.heldValue(kind, booking);
    const live = booking.status === 'confirmed';
    const blockedCode = live && plan.allowed && plan.forfeits ? ((await kind.forfeitBlocker?.(this.pool, booking.id)) ?? null) : null;
    if (blockedCode || (await this.paidInPerson(booking, staff, plan.returns))) plan.allowed = false;
    return {
      ...(blockedCode ? { blockedCode } : {}),
      bookingId: booking.id,
      status: booking.status,
      payMethod: booking.payMethod,
      cancellable: live && plan.allowed,
      requiresAcknowledgement: live && plan.allowed && plan.forfeits,
      cancelCutoffHours: booking.cancelCutoffHours,
      freeCancelUntil: freeCancelUntil(booking.startAt, booking.cancelCutoffHours).toISOString(),
      refund: live && plan.allowed && plan.returns ? value : NOTHING,
      forfeit: live && plan.allowed && plan.forfeits ? value : NOTHING,
      destination: live && plan.allowed && plan.returns ? destinationOf(booking.payMethod) : null,
    };
  }

  async cancel(
    kind: BookingKind,
    userId: string,
    bookingId: string,
    staff: TenantContext | null,
    options: { acknowledgeForfeit?: boolean } = {},
  ): Promise<void> {
    const booking = await this.requireBooking(kind, userId, bookingId, staff, kind.staffCancelRoles);
    if (booking.status === 'cancelled') {
      if (booking.refundAuthorized) await this.refundOrder(kind, booking, userId, staff ? 'venue_cancelled' : 'user_within_policy');
      return;
    }
    if (booking.status !== 'confirmed') throw new ApiException(409, 'CANCEL_NOT_REFUNDABLE');
    const plan = this.plan(kind, booking, staff !== null, new Date());
    if (plan.allowed && plan.forfeits) await this.assertMayForfeit(kind, this.pool, booking.id);
    if (await this.paidInPerson(booking, staff, plan.returns)) throw new ApiException(409, 'CANCEL_NOT_REFUNDABLE');
    if (!plan.allowed || (plan.forfeits && !options.acknowledgeForfeit)) throw new ApiException(409, 'CANCEL_NOT_REFUNDABLE');
    const reason = kind.cancelReason(staff !== null, !plan.forfeits);
    const refundsOrder = plan.returns && booking.payMethod === 'online' && booking.orderId !== null;
    if (refundsOrder) {
      // Authorise first: the refund policy reads this flag, and it stops a concurrent reschedule.
      await withTransaction(this.pool, (client) =>
        withRlsRole(client, kind.rlsRole, booking.tenantId, async () => {
          const updated = await client.query(
            `UPDATE ${kind.table} SET refund_authorized = true
             WHERE id = $1 AND status = 'confirmed' AND slot_ids = $2::uuid[] AND buyer_user_id IS NOT DISTINCT FROM $3`,
            [booking.id, booking.slotIds, booking.buyerUserId],
          );
          if ((updated.rowCount ?? 0) === 0) throw new ApiException(409, 'CONFLICT');
          await kind.noteReason(client, booking.id, reason);
        }),
      );
      await this.refundOrder(kind, booking, userId, reason);
    }
    await withTransaction(this.pool, async (client) => {
      const current = await this.lock(kind, client, booking);
      // The booking may have changed hands since it was read.
      if (current.buyerUserId !== booking.buyerUserId) throw new ApiException(409, 'CONFLICT');
      // The refund event may already have finished the cancel; staff bookkeeping still applies then.
      const done = current.status === 'cancelled';
      if (done && !refundsOrder) return;
      if (!done) {
        if (current.status !== 'confirmed' && !refundsOrder) throw new ApiException(409, 'CANCEL_NOT_REFUNDABLE');
        if (current.slotIds.join() !== booking.slotIds.join()) throw new ApiException(409, 'CONFLICT');
        // A share may have been paid since the first check; joining holds the same row lock.
        if (plan.forfeits) await this.assertMayForfeit(kind, client, booking.id);
        await this.scheduling.releaseByRef(client, booking.tenantId, { type: kind.refType, id: booking.id }, reason);
        if (plan.returns) await this.returnPrepaid(kind, client, booking);
      }
      if (staff) {
        await this.rules.voidStrike(client, booking.tenantId, kind.refType, booking.id, { membershipId: staff.membershipId, reason });
      }
      await withRlsRole(client, kind.rlsRole, booking.tenantId, async () => {
        if (!done) {
          await kind.markCancelled(client, booking.id, reason);
          if (plan.forfeits) await client.query(`UPDATE ${kind.table} SET forfeited_at = now() WHERE id = $1`, [booking.id]);
        }
        if (staff) {
          await this.audit.append({
            actorType: 'user',
            actorId: staff.userId,
            action: `${kind.refType}.staff_cancelled`,
            targetType: kind.refType,
            targetId: booking.id,
            metadata: { tenantId: booking.tenantId, membershipId: staff.membershipId, payMethod: booking.payMethod },
            client,
          });
        }
        if (!done) await kind.publishCancelled(client, booking, { reason, forfeited: plan.forfeits, refundRequested: refundsOrder });
      });
    });
  }

  /**
   * Finishes cancels and waivers whose money did not go out the first time. A refund commerce still holds is left to
   * its own retry; this runs once nothing is waiting, to send what was never reserved and to close the booking.
   */
  async resumeRefunds(kind: BookingKind): Promise<void> {
    const due = await this.pool.query<{ id: string }>(
      `SELECT b.id FROM ${kind.table} AS b
         JOIN core_commerce.order_line AS l ON l.line_type = $1 AND l.ref_id = b.id::text
         JOIN core_commerce."order" AS o ON o.id = l.order_id AND o.status IN ('paid', 'fulfilled', 'partially_refunded', 'refunded')
       WHERE b.refund_authorized AND (b.status::text = 'confirmed' OR b.waived_at IS NOT NULL AND l.amount_fen > l.refunded_fen)
         AND NOT EXISTS (SELECT 1 FROM core_commerce.refund AS r WHERE r.order_id = o.id AND r.status = 'pending' AND r.created_by <> 'system')
       LIMIT 100`,
      [kind.refundOrderLineType],
    );
    for (const { id } of due.rows) {
      try {
        await this.resumeRefund(kind, id);
      } catch (error) {
        this.logger.warn(`${kind.refType} ${id} refund not resumed: ${error instanceof Error ? error.message : 'error'}`);
      }
    }
  }

  private async resumeRefund(kind: BookingKind, bookingId: string): Promise<void> {
    const booking = await kind.load(bookingId);
    if (!booking?.refundAuthorized) return;
    if (booking.waivedAt) {
      await this.refundOrder(kind, booking, SYSTEM_ACTOR, 'forfeit_waived');
      return;
    }
    if (booking.status !== 'confirmed') return;
    // What the first attempt called it (a venue cancel stays a venue cancel in the messages).
    const asked = await this.pool.query<{ reason_code: string }>(
      `SELECT r.reason_code FROM core_commerce.refund AS r
         JOIN core_commerce.order_line AS l ON l.order_id = r.order_id AND l.line_type = $2 AND l.ref_id = $3
       WHERE r.order_id = $1 AND r.created_by = 'admin' AND (r.allocations IS NULL
         OR EXISTS (SELECT 1 FROM jsonb_array_elements(r.allocations) AS a WHERE a->>'lineId' = l.id::text))
       ORDER BY r.created_at DESC LIMIT 1`,
      [booking.orderId, kind.refundOrderLineType, booking.id],
    );
    const reason = asked.rows[0]?.reason_code ?? 'order_refunded';
    await this.refundOrder(kind, booking, SYSTEM_ACTOR, reason);
    // The refund event closes the booking too; whichever gets the row first does it.
    await withTransaction(this.pool, async (client) => {
      const current = await this.lock(kind, client, booking);
      if (current.status !== 'confirmed') return;
      await this.scheduling.releaseByRef(client, booking.tenantId, { type: kind.refType, id: booking.id }, 'refund_completed');
      await withRlsRole(client, kind.rlsRole, booking.tenantId, async () => {
        await kind.markCancelled(client, booking.id, reason);
        await kind.publishCancelled(client, booking, { reason, forfeited: false, refundRequested: true });
      });
    });
  }

  /** Cancel a booking whose order was refunded elsewhere. Runs in the event consumer's transaction. */
  async finishRefunded(kind: BookingKind, client: PoolClient, bookingId: string, reason: string): Promise<void> {
    const booking = await kind.load(bookingId);
    if (!booking || (booking.status !== 'confirmed' && booking.status !== 'checked_in')) return;
    const current = await this.lock(kind, client, booking);
    if (current.status !== 'confirmed' && current.status !== 'checked_in') return;
    await this.scheduling.releaseByRef(client, booking.tenantId, { type: kind.refType, id: booking.id }, reason);
    await withRlsRole(client, kind.rlsRole, booking.tenantId, async () => {
      await kind.markCancelled(client, booking.id, reason);
      await kind.publishCancelled(client, booking, { reason, forfeited: false, refundRequested: reason !== 'order_refunded' });
    });
  }

  /** Staff forgive a late cancel or a no-show: the money, sessions or balance go back and the strike is dropped. */
  async waive(kind: BookingKind, actor: TenantContext, bookingId: string, reason: string): Promise<void> {
    if (!MANAGE_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    await this.tenancy.assertOperational(actor.tenantId);
    const booking = await kind.load(bookingId);
    if (!booking || booking.tenantId !== actor.tenantId) throw new ApiException(404, 'NOT_FOUND');
    if (booking.waivedAt) {
      if (booking.refundAuthorized) await this.refundOrder(kind, booking, actor.userId, 'forfeit_waived');
      return;
    }
    const noShow = (current: BookingRecord) => current.status === 'confirmed' && current.endAt.getTime() <= Date.now();
    const eligible = (current: BookingRecord) =>
      current.channel === 'app' && !current.waivedAt && ((current.status === 'cancelled' && current.forfeitedAt !== null) || noShow(current));
    if (!eligible(booking)) throw new ApiException(409, 'WAIVE_NOT_ALLOWED');
    const refundsOrder = booking.payMethod === 'online' && booking.orderId !== null;
    await withTransaction(this.pool, async (client) => {
      const current = await this.lock(kind, client, booking);
      if (current.waivedAt) return;
      if (!eligible(current)) throw new ApiException(409, 'WAIVE_NOT_ALLOWED');
      if (current.status === 'confirmed') {
        await this.scheduling.releaseByRef(client, booking.tenantId, { type: kind.refType, id: booking.id }, 'forfeit_waived');
      }
      await this.returnPrepaid(kind, client, booking);
      await this.rules.voidStrike(client, booking.tenantId, kind.refType, booking.id, { membershipId: actor.membershipId, reason });
      await withRlsRole(client, kind.rlsRole, booking.tenantId, async () => {
        if (current.status === 'confirmed') await kind.markCancelled(client, booking.id, 'forfeit_waived');
        await kind.waived?.(client, booking);
        await client.query(
          `UPDATE ${kind.table}
           SET waived_at = now(), waived_by_membership_id = $2, waive_reason = $3, refund_authorized = $4
           WHERE id = $1`,
          [booking.id, actor.membershipId, reason, refundsOrder],
        );
        await this.audit.append({
          actorType: 'user',
          actorId: actor.userId,
          action: `${kind.refType}.forfeit_waived`,
          targetType: kind.refType,
          targetId: booking.id,
          metadata: { reason, tenantId: booking.tenantId, membershipId: actor.membershipId, payMethod: booking.payMethod },
          client,
        });
        await this.events.publish(
          'booking.forfeit_waived',
          {
            refType: kind.refType,
            bookingId: booking.id,
            tenantId: booking.tenantId,
            buyerUserId: booking.buyerUserId,
            payMethod: booking.payMethod,
            occurredAt: new Date().toISOString(),
          },
          client,
        );
      });
    });
    if (refundsOrder) await this.refundOrder(kind, booking, actor.userId, 'forfeit_waived');
  }

  async rescheduleQuote(kind: BookingKind, userId: string, bookingId: string, tenantHeader: string | undefined, slotIds: string[]) {
    const staff = await this.staffFrom(userId, tenantHeader);
    if (!staff) throw new ApiException(403, 'FORBIDDEN');
    const booking = await this.requireBooking(kind, userId, bookingId, staff, MANAGE_ROLES);
    await this.tenancy.assertOperational(booking.tenantId);
    if (booking.status !== 'confirmed' || booking.refundAuthorized) throw new ApiException(409, 'CONFLICT');
    if (new Set(slotIds).size !== slotIds.length) throw new ApiException(400, 'VALIDATION_FAILED');
    const { totalFen } = await this.priceMove(kind, booking, staff, slotIds);
    return { originalTotalFen: booking.totalFen, totalFen, differenceFen: totalFen - booking.totalFen };
  }

  private async priceMove(kind: BookingKind, booking: BookingRecord, staff: TenantContext | null, slotIds: string[]) {
    if (!staff && !isFreeToCancel(new Date(), booking.startAt, booking.cancelCutoffHours)) {
      throw new ApiException(409, 'RESCHEDULE_WINDOW_CLOSED');
    }
    const quote = await kind.quoteMove(booking, slotIds);
    if (quote.slots.some((slot) => slot.status !== 'free' && slot.bookingRefId !== booking.id)) {
      throw new ApiException(409, 'SLOT_UNAVAILABLE');
    }
    if ((staff ? quote.endAt : quote.startAt).getTime() <= Date.now()) throw new ApiException(409, 'BOOKING_IN_PAST');
    if (!staff && booking.buyerUserId) {
      await this.rules.assertAppBooking({
        tenantId: booking.tenantId,
        locationId: quote.locationId,
        userId: booking.buyerUserId,
        startAt: quote.startAt,
        excludeId: booking.id,
      });
    }
    const sameLength = quote.endAt.getTime() - quote.startAt.getTime() === booking.endAt.getTime() - booking.startAt.getTime();
    let totalFen = kind.sameLengthKeepsPrice && sameLength ? booking.totalFen : quote.totalFen;
    if (booking.payMethod === 'package') {
      if (quote.slotIds.length !== booking.slotIds.length) throw new ApiException(409, 'RESCHEDULE_PRICE_MISMATCH');
      totalFen = booking.totalFen;
    } else if (totalFen !== booking.totalFen) {
      if (booking.payMethod === 'online') throw new ApiException(409, 'RESCHEDULE_PRICE_MISMATCH');
    }
    return { quote, totalFen };
  }

  async reschedule(
    kind: BookingKind,
    userId: string,
    bookingId: string,
    staff: TenantContext | null,
    input: { slotIds: string[]; expectedTotalFen?: number },
  ): Promise<void> {
    if (new Set(input.slotIds).size !== input.slotIds.length) throw new ApiException(400, 'VALIDATION_FAILED');
    const found = await this.requireBooking(kind, userId, bookingId, staff, MANAGE_ROLES);
    await this.tenancy.assertOperational(found.tenantId);
    await this.rules.withBookerLock(found.buyerUserId ?? found.id, async () => {
      const booking = await this.requireBooking(kind, userId, bookingId, staff, MANAGE_ROLES);
      if (booking.status !== 'confirmed' || booking.refundAuthorized) throw new ApiException(409, 'CONFLICT');
      if ([...input.slotIds].sort().join() === [...booking.slotIds].sort().join()) return;
      const { quote, totalFen } = await this.priceMove(kind, booking, staff, input.slotIds);
      if ((totalFen !== booking.totalFen || input.expectedTotalFen !== undefined) && input.expectedTotalFen !== totalFen) {
        throw new ApiException(409, 'PRICE_CHANGED');
      }
      await withTransaction(this.pool, async (client) => {
        const current = await this.lock(kind, client, booking);
        if (current.status !== 'confirmed' || current.refundAuthorized || current.slotIds.join() !== booking.slotIds.join()) {
          throw new ApiException(409, 'CONFLICT');
        }
        if (current.buyerUserId !== booking.buyerUserId) throw new ApiException(409, 'CONFLICT');
        await kind.assertMovable?.(client, booking.id);
        const ref = { type: kind.refType, id: booking.id };
        await this.scheduling.releaseByRef(client, booking.tenantId, ref, 'rescheduled');
        await this.scheduling.bookSlots(client, booking.tenantId, quote.slotIds, ref);
        if (booking.payMethod === 'member_card' && totalFen !== booking.totalFen) {
          await (this.provider('member_card') as StoredValueProvider).settle(
            client,
            { tenantId: booking.tenantId, userId: booking.buyerUserId as string, refType: kind.refType, refId: booking.id },
            totalFen - booking.totalFen,
          );
        }
        if (booking.payMethod === 'package') {
          await (this.provider('package') as PrepaidSessionProvider).assertCovers(client, booking.tenantId, booking.id, quote.startAt);
        }
        const after: BookingRecord = { ...booking, slotIds: quote.slotIds, startAt: quote.startAt, endAt: quote.endAt, totalFen };
        // A moved booking can be missed again, so any strike for the old time is removed rather than marked waived.
        if (staff) await this.rules.removeStrike(client, booking.tenantId, kind.refType, booking.id);
        if (booking.orderId) {
          const text = kind.lineText(quote);
          await this.commerce.relabelLine(client, booking.orderId, { type: kind.refundOrderLineType, refId: booking.id }, text);
        }
        await withRlsRole(client, kind.rlsRole, booking.tenantId, async () => {
          await client.query(`UPDATE ${kind.table} SET slot_ids = $2::uuid[], start_at = $3, end_at = $4, total_fen = $5 WHERE id = $1`, [
            booking.id,
            quote.slotIds,
            quote.startAt,
            quote.endAt,
            totalFen,
          ]);
          await kind.applyMove(client, booking, quote, totalFen);
          if (staff) {
            await this.audit.append({
              actorType: 'user',
              actorId: staff.userId,
              action: `${kind.refType}.staff_rescheduled`,
              targetType: kind.refType,
              targetId: booking.id,
              metadata: {
                tenantId: booking.tenantId,
                membershipId: staff.membershipId,
                previousStartAt: booking.startAt.toISOString(),
                startAt: quote.startAt.toISOString(),
              },
              client,
            });
          }
          await kind.publishChanged(client, booking, after, staff ? 'staff' : 'member');
        });
      });
    });
  }

  private async assertMayForfeit(kind: BookingKind, db: Pool | PoolClient, bookingId: string): Promise<void> {
    const code = await kind.forfeitBlocker?.(db, bookingId);
    if (code) throw new ApiException(409, code);
  }

  private plan(kind: BookingKind, booking: BookingRecord, staff: boolean, now: Date): { allowed: boolean; returns: boolean; forfeits: boolean } {
    // A refund already authorised (an earlier attempt that did not finish) is completed, never turned into a forfeit.
    if (booking.refundAuthorized) return { allowed: true, returns: true, forfeits: false };
    const free = isFreeToCancel(now, booking.startAt, booking.cancelCutoffHours);
    if (booking.channel === 'desk') {
      const allowed = staff || !kind.deskCutoffApplies || free;
      return { allowed, returns: kind.deskRefundsOrder, forfeits: false };
    }
    // Once the slot is over only a waiver, with its reason, gives anything back.
    if (staff) return { allowed: booking.endAt.getTime() > now.getTime(), returns: true, forfeits: false };
    if (booking.startAt.getTime() <= now.getTime()) return { allowed: false, returns: false, forfeits: false };
    return { allowed: true, returns: free, forfeits: !free };
  }

  /** Cash taken at the desk can only be handed back by the venue, so the buyer cannot cancel that booking alone. */
  private async paidInPerson(booking: BookingRecord, staff: TenantContext | null, returns: boolean): Promise<boolean> {
    if (staff || !returns || booking.payMethod !== 'online' || !booking.orderId) return false;
    return this.commerce.isOfflinePaid(booking.orderId);
  }

  private async heldValue(kind: BookingKind, booking: BookingRecord): Promise<Value> {
    if (booking.payMethod !== 'online') return securedValue(booking.payMethod, booking.totalFen, booking.slotIds.length);
    return { fen: await this.lineRemaining(kind, booking), sessions: 0 };
  }

  private async returnPrepaid(kind: BookingKind, client: PoolClient, booking: BookingRecord): Promise<void> {
    const payer = booking.payerUserId ?? booking.buyerUserId;
    if (booking.payMethod === 'member_card' && payer) {
      await (this.provider('member_card') as StoredValueProvider).refundAll(client, {
        tenantId: booking.tenantId,
        userId: payer,
        refType: kind.refType,
        refId: booking.id,
      });
    }
    if (booking.payMethod === 'package') {
      await (this.provider('package') as PrepaidSessionProvider).restore(client, booking.tenantId, booking.id);
    }
  }

  private provider(payMethod: PrepaidMethod): StoredValueProvider | PrepaidSessionProvider {
    const provider = payMethod === 'member_card' ? this.extensions.storedValue() : this.extensions.prepaidSessions();
    if (!provider) throw new ApiException(409, 'MODULE_NOT_ENABLED');
    return provider;
  }

  private async lineRemaining(kind: BookingKind, booking: BookingRecord): Promise<number> {
    if (!booking.orderId) return 0;
    const rows = await this.pool.query<{ remaining: number }>(
      `SELECT GREATEST(amount_fen - refunded_fen, 0) AS remaining FROM core_commerce.order_line
       WHERE order_id = $1 AND line_type = $2 AND ref_id = $3`,
      [booking.orderId, kind.refundOrderLineType, booking.id],
    );
    return Number(rows.rows[0]?.remaining ?? 0);
  }

  private async refundOrder(kind: BookingKind, booking: BookingRecord, actorId: string, reason: string): Promise<void> {
    if (!booking.orderId) return;
    await this.resendRefund(kind, booking, actorId, reason);
    const remaining = await this.lineRemaining(kind, booking);
    if (remaining <= 0) return;
    const reasonText = reason === 'forfeit_waived' ? '场馆免除扣款' : reason.startsWith('user') || reason.startsWith('buyer') ? '截止时间前取消预约' : '场馆取消预约';
    // Only staff can give desk money back: it is handed over in person.
    const staffReason = reason === 'venue_cancelled' || reason === 'forfeit_waived';
    const line = { type: kind.refundOrderLineType, refId: booking.id };
    if (staffReason && (await this.commerce.recordOfflineRefund(actorId, booking.orderId, line, { code: reason, text: reasonText }))) return;
    try {
      // Only this booking's line: a mixed order must not lose money from, or cancel, a neighbouring booking.
      // Accepted by the provider is enough to cancel: the money is reserved and commerce sees it arrive.
      await isOnItsWay(
        this.commerce.refund(
          actorId,
          booking.orderId,
          { amountFen: remaining, reasonCode: reason, reasonText },
          { line: { type: kind.refundOrderLineType, refId: booking.id } },
        ),
      );
    } catch (error) {
      if (!(error instanceof ApiException) || error.code !== 'REFUND_AMOUNT_EXCEEDS_REMAINING') throw error;
      if ((await this.lineRemaining(kind, booking)) > 0) throw error;
    }
  }

  /**
   * An earlier attempt the provider did not take stays reserved on the line, so nothing looks left to refund. Asking for
   * the same amount again is what sends it.
   */
  private async resendRefund(kind: BookingKind, booking: BookingRecord, actorId: string, reason: string): Promise<void> {
    const rows = await this.pool.query<{ amount_fen: number }>(
      `SELECT r.amount_fen FROM core_commerce.refund AS r
       JOIN core_commerce.order_line AS l ON l.order_id = r.order_id AND l.line_type = $2 AND l.ref_id = $3
       WHERE r.order_id = $1 AND r.status = 'pending' AND r.request_key IS NULL AND r.created_by = 'admin'
         AND r.amount_fen <= l.refunded_fen
       ORDER BY r.created_at`,
      [booking.orderId, kind.refundOrderLineType, booking.id],
    );
    for (const row of rows.rows) {
      await isOnItsWay(
        this.commerce.refund(
          actorId,
          booking.orderId as string,
          { amountFen: row.amount_fen, reasonCode: reason, reasonText: '取消预约退款' },
          { line: { type: kind.refundOrderLineType, refId: booking.id } },
        ),
      );
    }
  }

  private async lock(kind: BookingKind, client: PoolClient, booking: BookingRecord): Promise<BookingRecord> {
    return withRlsRole(client, kind.rlsRole, booking.tenantId, async () => {
      const rows = await client.query<BookingRecord>(
        `SELECT status::text AS status, slot_ids AS "slotIds", buyer_user_id AS "buyerUserId", refund_authorized AS "refundAuthorized",
                forfeited_at AS "forfeitedAt", waived_at AS "waivedAt"
         FROM ${kind.table} WHERE id = $1 FOR UPDATE`,
        [booking.id],
      );
      const row = rows.rows[0];
      if (!row) throw new ApiException(404, 'NOT_FOUND');
      return { ...booking, ...row };
    });
  }

  private async requireBooking(
    kind: BookingKind,
    userId: string,
    bookingId: string,
    staff: TenantContext | null,
    roles: ReadonlySet<string>,
  ): Promise<BookingRecord> {
    const booking = await kind.load(bookingId);
    if (!booking) throw new ApiException(404, 'NOT_FOUND');
    if (staff) {
      if (staff.tenantId !== booking.tenantId || !roles.has(staff.role)) throw new ApiException(403, 'FORBIDDEN');
    } else if (booking.buyerUserId !== userId) {
      throw new ApiException(404, 'NOT_FOUND');
    }
    return booking;
  }

  /** Staff context for a request that carries X-Tenant-Id, otherwise null (the caller is the buyer). */
  async staffFrom(userId: string, tenantHeader: string | undefined): Promise<TenantContext | null> {
    if (!tenantHeader) return null;
    if (!UUID_RE.test(tenantHeader)) throw new ApiException(400, 'INVALID_TENANT_HEADER');
    const actor = await this.tenancy.resolveMembership(userId, tenantHeader);
    if (!actor) throw new ApiException(403, 'NOT_TENANT_MEMBER');
    return actor;
  }
}
