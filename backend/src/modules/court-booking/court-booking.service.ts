import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { orderCancelledSchema, orderPaidSchema, orderRefundedSchema } from '../../contracts/events/platform';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { CommerceService } from '../../core/commerce/commerce.service';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { EventBus } from '../../core/kernel/events/event-bus';
import {
  ExtensionRegistry,
  type AdvisorToolContext,
  type CheckoutHoldContext,
  type CheckoutPriceInput,
  type CheckoutPricedLine,
  type BookingUsageSource,
} from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { withTransaction } from '../../core/kernel/db/tx';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { BookingEngine, BOOKING_COLUMNS, type BookingKind, type BookingQuote, type BookingRecord } from '../scheduling/booking-engine.service';
import { BookingRulesService } from '../scheduling/booking-rules.service';
import { pageOf, parseListQuery, type ListQuery } from '../scheduling/booking-list';
import { freeCancelUntil, isFreeToCancel, type PayMethod, type PrepaidMethod } from '../scheduling/booking-terms';
import { SchedulingService } from '../scheduling/scheduling.service';
import { addCalendarDays, DISPLAY_TIMEZONE, displayLocal, isRealDate, slotsAreContiguous } from '../scheduling/scheduling.policy';
import { courtNoticeSource } from './court-booking.notices';
import { assertUnshared, endShares, forfeitBlocker } from './court-share.ledger';
import {
  clockText,
  COURT_AWAITING_USE,
  courtSubtitle,
  courtTitle,
  DEFAULT_PEAK_MULTIPLIER,
  DEFAULT_PROMO_MULTIPLIER,
  DEFAULT_SPORT_ID,
  HOLD_TTL_SECONDS,
  multiplierText,
  type PricingRule,
  slotMultiplier,
  slotPriceFen,
  TOKEN_TTL_MS,
  withinCheckInWindow,
} from './court-booking.policy';
import { checkInUrl, signCheckInToken, tokenVersion, verifyCheckInToken, type CheckInClaims } from './court-booking.token';
import { withCourtBookingTransaction } from './court-booking.tx';

const STAFF_CANCEL_ROLES = new Set(['owner', 'manager', 'front_desk', 'coach']);
const CHECKIN_ROLES = new Set(['owner', 'manager', 'front_desk']);
const TRANSFERRED_TOKEN_OFFSET = 10_000_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SnapshotLine {
  slotId: string;
  startAt: string;
  endAt: string;
  multiplier: string;
  priceFen: number;
}

interface PricingSnapshot {
  locationName: string;
  resourceName: string;
  sportId: string;
  lines: SnapshotLine[];
  totalFen: number;
  cancelReason?: string;
}

interface BookingRow {
  id: string;
  tenant_id: string;
  location_id: string;
  buyer_user_id: string | null;
  order_id: string | null;
  status: 'draft' | 'confirmed' | 'cancelled' | 'checked_in';
  slot_ids: string[];
  resource_id: string;
  total_fen: number;
  pricing_snapshot: PricingSnapshot;
  cancelled_at: Date | null;
  checked_in_at: Date | null;
  check_in_override: boolean;
  check_in_override_reason: string | null;
  check_in_override_membership_id: string | null;
  check_in_token_version: number;
  created_at: Date;
  pay_method: PayMethod;
  channel: 'app' | 'desk';
  cancel_cutoff_hours: number;
  forfeited_at: Date | null;
  waived_at: Date | null;
  refund_authorized: boolean;
  payer_user_id: string | null;
}

const BOOKING_ROW = `id, tenant_id, location_id, buyer_user_id, order_id, status::text AS status, slot_ids, resource_id,
              total_fen, pricing_snapshot, cancelled_at, checked_in_at, check_in_override, check_in_override_reason,
              check_in_override_membership_id, check_in_token_version, created_at, pay_method, channel,
              cancel_cutoff_hours, forfeited_at, waived_at, refund_authorized, payer_user_id`;

interface CourtQuote extends BookingQuote {
  location: LocationRow;
  lines: SlotQuote[];
}

interface SlotQuote {
  bookingRefId?: string | null;
  id: string;
  tenantId: string;
  resourceId: string;
  locationId: string;
  resourceName: string;
  sportId: string | null;
  resourceType: string;
  startAt: Date;
  endAt: Date;
  status: string;
  displayIndex: number;
  priceFen: number;
  multiplier: string;
}

interface LocationRow {
  id: string;
  tenant_id: string;
  name: string;
  type: string;
}

@Injectable()
export class CourtBookingService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(SchedulingService) private readonly scheduling: SchedulingService,
    @Inject(CommerceService) private readonly commerce: CommerceService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(BookingEngine) private readonly engine: BookingEngine,
    @Inject(BookingRulesService) private readonly rules: BookingRulesService,
  ) {}

  onModuleInit(): void {
    this.extensions.registerBookingNotices(courtNoticeSource(this.pool));
    this.extensions.registerBookingUsage(this.usage());
    this.extensions.registerDeskHold({
      lineType: 'court_booking',
      createHold: (input) => this.createDeskHold(input),
    });
    this.extensions.registerDeskCheckIn({
      targetType: 'court_booking',
      checkIn: (actor, targetId) => this.staffCheckIn(actor, targetId),
    });
    this.extensions.registerAdvisorTool({
      tools: async () => [
        {
          name: 'checkCourtAvailability',
          description: 'Free court slots for a location on a date',
          descriptionZh: '查询场地某天的空闲场次',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['locationId', 'date'],
            properties: {
              locationId: { type: 'string', format: 'uuid' },
              date: { type: 'string' },
            },
          },
          execute: (context, args) => this.courtAvailability(context, args),
        },
      ],
    });
    this.extensions.registerRefundFollowUp({ id: 'court-booking.refunds', run: () => this.engine.resumeRefunds(this.kind) });
    this.events.subscribe({
      id: 'court-booking.order-paid',
      moduleId: 'court-booking',
      event: 'order.paid',
      handle: async (payload, _event, client) => {
        await this.onOrderPaid(payload, client as PoolClient);
      },
    });
    this.events.subscribe({
      id: 'court-booking.order-cancelled',
      moduleId: 'court-booking',
      event: 'order.cancelled',
      handle: async (payload, _event, client) => {
        await this.onOrderCancelled(payload, client as PoolClient);
      },
    });
    this.events.subscribe({
      id: 'court-booking.order-refunded',
      moduleId: 'court-booking',
      event: 'order.refunded',
      handle: async (payload, _event, client) => {
        await this.onOrderRefunded(payload, client as PoolClient);
      },
    });
  }

  async grid(locationId: string, date: string | undefined): Promise<Record<string, unknown>> {
    if (!date || !isRealDate(date)) throw new ApiException(400, 'VALIDATION_FAILED');
    const location = await this.loadLocation(locationId);
    if (!location) throw new ApiException(404, 'LOCATION_NOT_FOUND');
    const pricing = await this.loadPricing(location.tenant_id, location.id);
    const start = new Date(`${date}T00:00:00+08:00`);
    const end = new Date(`${addCalendarDays(date, 1)}T00:00:00+08:00`);
    const slots = await this.pool.query<{
      id: string;
      resource_id: string;
      resource_name: string;
      display_index: number;
      start_at: Date;
      end_at: Date;
      status: string;
    }>(
      `SELECT s.id, s.resource_id, r.name AS resource_name, r.display_index, s.start_at, s.end_at, s.status::text AS status
       FROM mod_scheduling.slot AS s
       JOIN mod_scheduling.resource AS r ON r.id = s.resource_id
       WHERE r.tenant_id = $1 AND r.location_id = $2 AND r.type = 'court' AND r.status = 'active'
         AND s.start_at >= $3 AND s.start_at < $4
       ORDER BY r.display_index, r.name, s.start_at, s.id`,
      [location.tenant_id, location.id, start, end],
    );
    const grouped = new Map<string, { id: string; name: string; displayIndex: number; slots: Record<string, unknown>[] }>();
    for (const slot of slots.rows) {
      const resource = grouped.get(slot.resource_id) ?? {
        id: slot.resource_id,
        name: slot.resource_name,
        displayIndex: slot.display_index,
        slots: [],
      };
      const minutes = minutesBetween(slot.start_at, slot.end_at);
      const priceFen = pricing ? slotPriceFen(pricing.basePriceFenPerHour, minutes, slotMultiplier(slot.start_at, pricing)) : null;
      resource.slots.push({
        id: slot.id,
        startAt: slot.start_at.toISOString(),
        endAt: slot.end_at.toISOString(),
        status: slot.status,
        displayLocal: displayLocal(slot.start_at, slot.end_at),
        priceFen,
      });
      grouped.set(slot.resource_id, resource);
    }
    return { timezone: DISPLAY_TIMEZONE, locationId: location.id, date, resources: [...grouped.values()] };
  }

  async createDeskHold(input: { buyerUserId: string | null; locationId?: string; slotIds: string[] }): Promise<{ holdId: string }> {
    if (!input.locationId) throw new ApiException(400, 'VALIDATION_FAILED');
    if (input.buyerUserId) await this.limits.hit(`court-booking:hold:${input.buyerUserId}`, 30, 60 * 60 * 1000, 'RATE_LIMITED');
    // Front desk: no venue booking limits and no forfeit, whoever the buyer is.
    const held = await this.insertDraft(input.buyerUserId, { locationId: input.locationId, slotIds: input.slotIds }, 'desk');
    return { holdId: String(held.holdId) };
  }

  async createHold(buyerUserId: string, input: { locationId: string; slotIds: string[] }): Promise<Record<string, unknown>> {
    await this.limits.hit(`court-booking:hold:${buyerUserId}`, 30, 60 * 60 * 1000, 'RATE_LIMITED');
    return this.rules.withBookerLock(buyerUserId, () => this.insertDraft(buyerUserId, input, 'app'));
  }

  private async insertDraft(
    buyerUserId: string | null,
    input: { locationId: string; slotIds: string[] },
    channel: 'app' | 'desk',
  ): Promise<Record<string, unknown>> {
    if (new Set(input.slotIds).size !== input.slotIds.length) throw new ApiException(400, 'VALIDATION_FAILED');
    const quoted = await this.quote(input.locationId, input.slotIds);
    if (quoted.slots.some((slot) => slot.status !== 'free')) throw new ApiException(409, 'SLOT_UNAVAILABLE');
    const createdAt = new Date();
    const id = randomUUID();
    const snapshot = snapshotOf(quoted.location, quoted.slots);
    const startAt = earliest(snapshot);
    const rules =
      channel === 'app' && buyerUserId
        ? await this.rules.assertAppBooking({
            tenantId: quoted.location.tenant_id,
            locationId: quoted.location.id,
            userId: buyerUserId,
            startAt,
          })
        : await this.rules.rulesFor(quoted.location.tenant_id, quoted.location.id);
    await withCourtBookingTransaction(this.pool, quoted.location.tenant_id, async (client) => {
      await client.query(
        `INSERT INTO mod_court_booking.court_booking
          (id, tenant_id, location_id, buyer_user_id, status, slot_ids, resource_id, total_fen, pricing_snapshot, created_at,
           channel, cancel_cutoff_hours, start_at, end_at)
         VALUES ($1, $2, $3, $4, 'draft', $5::uuid[], $6, $7, $8::jsonb, $9, $10, $11, $12, $13)`,
        [
          id,
          quoted.location.tenant_id,
          quoted.location.id,
          buyerUserId,
          quoted.slots.map((slot) => slot.id),
          quoted.slots[0]?.resourceId,
          snapshot.totalFen,
          JSON.stringify(snapshot),
          createdAt,
          channel,
          rules.cancelCutoffHours,
          startAt,
          latest(snapshot),
        ],
      );
    });
    return {
      holdId: id,
      totalFen: snapshot.totalFen,
      expiresAt: new Date(createdAt.getTime() + HOLD_TTL_SECONDS * 1000).toISOString(),
      cancelCutoffHours: rules.cancelCutoffHours,
      freeCancelUntil: freeCancelUntil(startAt, rules.cancelCutoffHours).toISOString(),
    };
  }

  quoteBooking(userId: string, input: { locationId: string; slotIds: string[] }): Promise<Record<string, unknown>> {
    return this.quoteCourt(input.locationId, input.slotIds).then((quote) =>
      this.engine.terms({ kind: this.kind, userId, quote, methods: ['online', 'member_card'] }),
    );
  }

  async bookPrepaid(
    userId: string,
    idempotencyKey: string,
    input: { locationId: string; slotIds: string[]; payMethod: PrepaidMethod; expectedTotalFen?: number },
  ): Promise<Record<string, unknown>> {
    if (new Set(input.slotIds).size !== input.slotIds.length) throw new ApiException(400, 'VALIDATION_FAILED');
    const id = await this.engine.createPrepaid(this.kind, {
      userId,
      idempotencyKey,
      payMethod: input.payMethod,
      memberId: null,
      expectedTotalFen: input.expectedTotalFen,
      request: [input.locationId, [...input.slotIds].sort(), input.payMethod],
      quote: () => this.quoteCourt(input.locationId, input.slotIds),
    });
    return this.presentById(id);
  }

  async cancellationQuote(userId: string, bookingId: string, tenantHeader?: string): Promise<Record<string, unknown>> {
    const quote = await this.engine.cancellationQuote(this.kind, userId, bookingId, await this.engine.staffFrom(userId, tenantHeader));
    return this.sharedQuote(bookingId, quote);
  }

  /** What actually comes back to this owner once others have paid towards the booking. */
  private async sharedQuote(bookingId: string, quote: Record<string, unknown>): Promise<Record<string, unknown>> {
    const rows = await this.pool.query<{ kind: string; method: string; amount_fen: number; returned: boolean }>(
      `SELECT s.kind, s.pay_method AS method, s.amount_fen, s.payout = 'returned' AS returned
       FROM mod_court_booking.court_share AS s WHERE s.booking_id = $1 AND (s.payout = 'returned' OR (s.kind = 'transfer' AND s.status = 'paid'))`,
      [bookingId],
    );
    const bought = rows.rows.find((row) => row.kind === 'transfer');
    const returned = rows.rows.filter((row) => row.returned).reduce((sum, row) => sum + row.amount_fen, 0);
    const adjust = (value: unknown): unknown => {
      const money = value as { fen: number; sessions: number };
      if (money.fen === 0 && !bought) return money;
      if (bought) return { ...money, fen: bought.amount_fen };
      // An online payment's remainder is already net of what was returned.
      return quote.payMethod === 'member_card' ? { ...money, fen: Math.max(0, money.fen - returned) } : money;
    };
    const refunds = quote.destination !== null;
    return {
      ...quote,
      ...(bought ? { payMethod: bought.method, destination: refunds ? (bought.method === 'online' ? 'original_payment' : 'member_card') : null } : {}),
      refund: refunds ? adjust(quote.refund) : quote.refund,
      forfeit: quote.requiresAcknowledgement ? adjust(quote.forfeit) : quote.forfeit,
    };
  }

  private async owedToPayer(bookingId: string): Promise<number> {
    const rows = await this.pool.query<{ fen: number }>(
      `SELECT coalesce(sum(s.amount_fen), 0)::int AS fen FROM mod_court_booking.court_share AS s
       WHERE s.booking_id = $1 AND s.payout = 'sending'
         AND NOT EXISTS (SELECT 1 FROM core_commerce.refund AS r WHERE r.request_key = 'courtshare:' || s.booking_id || ':' || s.id)`,
      [bookingId],
    );
    return rows.rows[0]?.fen ?? 0;
  }

  rescheduleQuote(userId: string, bookingId: string, slotIds: string[], tenantHeader?: string) {
    return this.engine.rescheduleQuote(this.kind, userId, bookingId, tenantHeader, slotIds);
  }

  async reschedule(
    userId: string,
    bookingId: string,
    input: { slotIds: string[]; expectedTotalFen?: number },
    tenantHeader?: string,
  ): Promise<Record<string, unknown>> {
    await this.engine.reschedule(this.kind, userId, bookingId, await this.engine.staffFrom(userId, tenantHeader), input);
    return this.presentById(bookingId);
  }

  async waive(actor: TenantContext, bookingId: string, reason: string): Promise<Record<string, unknown>> {
    await this.engine.waive(this.kind, actor, bookingId, reason);
    return this.presentById(bookingId);
  }

  async priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    if (input.quantity !== 1 || !input.refId) throw new Error('court booking line is invalid');
    const booking = await this.loadBooking(input.refId);
    if (!booking || booking.status !== 'draft' || booking.buyer_user_id !== input.buyerUserId) throw new Error('court booking hold is missing');
    if (expired(booking.created_at)) throw new Error('court booking hold expired');
    const quoted = await this.quote(booking.location_id, booking.slot_ids);
    const snapshot = snapshotOf(quoted.location, quoted.slots);
    await withCourtBookingTransaction(this.pool, booking.tenant_id, async (client) => {
      await client.query(
        `UPDATE mod_court_booking.court_booking
         SET total_fen = $2, pricing_snapshot = $3::jsonb, slot_ids = $4::uuid[], resource_id = $5, start_at = $7, end_at = $8
         WHERE id = $1 AND tenant_id = $6 AND status = 'draft'`,
        [
          booking.id,
          snapshot.totalFen,
          JSON.stringify(snapshot),
          quoted.slots.map((slot) => slot.id),
          quoted.slots[0]?.resourceId,
          booking.tenant_id,
          earliest(snapshot),
          latest(snapshot),
        ],
      );
    });
    const start = new Date(snapshot.lines[0]?.startAt ?? 0);
    const end = new Date(snapshot.lines[snapshot.lines.length - 1]?.endAt ?? 0);
    return {
      unitPriceFen: snapshot.totalFen,
      title: courtTitle(snapshot.locationName),
      subtitle: courtSubtitle(snapshot.resourceName, start, end),
      displayStatus: COURT_AWAITING_USE,
      autoFulfill: false,
      holdTtlSeconds: HOLD_TTL_SECONDS,
      refType: 'court_booking',
      refId: booking.id,
      memberId: null,
      metadata: {
        bookingRef: { type: 'court_booking', id: booking.id },
        tenantId: booking.tenant_id,
        locationId: booking.location_id,
        resourceId: quoted.slots[0]?.resourceId ?? booking.resource_id,
        slotIds: quoted.slots.map((slot) => slot.id),
        sportId: snapshot.sportId,
      },
    };
  }

  async holdLine(refId: string, context: CheckoutHoldContext | undefined): Promise<void> {
    if (!context?.orderId || !context.expiresAt) throw new Error('missing hold context');
    const booking = await this.loadBooking(refId);
    if (!booking || booking.status !== 'draft') throw new Error('court booking hold is missing');
    if (expired(booking.created_at)) throw new ApiException(409, 'HOLD_EXPIRED');
    if (booking.order_id && booking.order_id !== context.orderId) throw new Error('hold is already attached');
    if (booking.order_id === context.orderId && (await this.countHeld(booking.slot_ids, context.orderId)) === booking.slot_ids.length) return;
    const orderId = context.orderId;
    const expiresAt = context.expiresAt;
    const attach = async (): Promise<void> => {
      const quoted = await this.quote(booking.location_id, booking.slot_ids);
      if (quoted.slots.some((slot) => slot.status !== 'free')) throw new ApiException(409, 'SLOT_UNAVAILABLE');
      await this.bindOrder(booking, orderId);
      try {
        await this.scheduling.holdSlots({ slotIds: booking.slot_ids, orderId, expiresAt });
      } catch (error) {
        await this.scheduling.releaseSlots(orderId).catch(() => undefined);
        await this.clearOrder(booking);
        throw error;
      }
    };
    const buyer = booking.buyer_user_id;
    if (booking.channel !== 'app' || !buyer) return attach();
    await this.rules.withBookerLock(buyer, async () => {
      await this.rules.assertAppBooking({
        tenantId: booking.tenant_id,
        locationId: booking.location_id,
        userId: buyer,
        startAt: earliest(booking.pricing_snapshot),
        excludeId: booking.id,
      });
      await attach();
    });
  }

  async confirmLine(refId: string, orderId: string): Promise<void> {
    const booking = await this.loadBooking(refId);
    if (!booking || booking.status !== 'draft' || booking.order_id !== orderId) throw new Error('court booking hold is missing');
    if ((await this.countHeld(booking.slot_ids, orderId)) !== booking.slot_ids.length) throw new Error('court booking slots are not held');
  }

  async releaseLine(refId: string): Promise<void> {
    const booking = await this.loadBooking(refId);
    if (!booking || booking.status !== 'draft' || !booking.order_id) return;
    await this.scheduling.releaseSlots(booking.order_id);
  }

  async refundPolicy(orderLine: {
    refId: string | null;
    amountFen: number;
    refundedFen: number;
  }): Promise<{ refundable: boolean; maxFen?: number }> {
    if (!orderLine.refId) return { refundable: false, maxFen: 0 };
    const booking = await this.loadBooking(orderLine.refId);
    if (!booking || booking.status === 'draft') return { refundable: false, maxFen: 0 };
    const free =
      booking.status === 'confirmed' && isFreeToCancel(new Date(), earliest(booking.pricing_snapshot), booking.cancel_cutoff_hours);
    const remaining = Math.max(0, orderLine.amountFen - orderLine.refundedFen);
    if (!booking.refund_authorized && !free) {
      // Past the cutoff only what joiners or a buyer have covered may go back.
      const owed = Math.min(remaining, await this.owedToPayer(booking.id));
      return owed > 0 ? { refundable: true, maxFen: owed } : { refundable: false, maxFen: 0 };
    }
    if (remaining <= 0) return { refundable: false, maxFen: 0 };
    return { refundable: true, maxFen: remaining };
  }

  async listMine(userId: string, query: ListQuery): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
    await this.limits.hit(`court-booking:mine:${userId}`, 60, 60_000, 'RATE_LIMITED');
    const { upcoming, limit, cursor } = parseListQuery(query);
    // Drafts are unpaid holds, and so is a cancelled online booking whose order was never paid.
    const rows = await this.pool.query<BookingRow & { sort_at: Date }>(
      `SELECT ${BOOKING_ROW}, COALESCE(start_at, created_at) AS sort_at
       FROM mod_court_booking.court_booking AS b
       WHERE buyer_user_id = $1 AND status <> 'draft'
         AND NOT (status = 'cancelled' AND pay_method = 'online' AND NOT EXISTS (
           SELECT 1 FROM core_commerce."order" AS o WHERE o.id = b.order_id AND o.paid_at IS NOT NULL))
         AND (status <> 'cancelled' AND COALESCE(end_at, created_at) > now()) = $2
         AND ($3::timestamptz IS NULL OR (COALESCE(start_at, created_at), id) ${upcoming ? '>' : '<'} ($3::timestamptz, $4::uuid))
       ORDER BY sort_at ${upcoming ? 'ASC' : 'DESC'}, id ${upcoming ? 'ASC' : 'DESC'}
       LIMIT $5`,
      [userId, upcoming, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
    );
    const { page, nextCursor } = pageOf(rows.rows, limit, (row) => row.sort_at);
    return { items: page.map(present), nextCursor };
  }

  async getBooking(userId: string, bookingId: string, tenantHeader?: string): Promise<Record<string, unknown>> {
    const booking = await this.loadBooking(bookingId);
    if (!booking) throw new ApiException(404, 'NOT_FOUND');
    if (booking.buyer_user_id === userId) return present(booking);
    const actor = await this.requireStaff(userId, tenantHeader);
    if (actor.tenantId !== booking.tenant_id) throw new ApiException(403, 'FORBIDDEN');
    return present(booking);
  }

  async cancel(
    userId: string,
    bookingId: string,
    tenantHeader?: string,
    options: { acknowledgeForfeit?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    const staff = tenantHeader ? await this.requireStaff(userId, tenantHeader) : null;
    await this.engine.cancel(this.kind, userId, bookingId, staff, options);
    return this.presentById(bookingId);
  }

  async checkInQr(userId: string, bookingId: string): Promise<{ payload: string }> {
    const booking = await this.loadBooking(bookingId);
    if (!booking || booking.buyer_user_id !== userId || booking.status !== 'confirmed') throw new ApiException(404, 'NOT_FOUND');
    // A booking that changed hands signs from another range, so the seller's QR cannot reappear for the same minutes.
    const version = tokenVersion(new Date()) + (booking.payer_user_id ? TRANSFERRED_TOKEN_OFFSET : 0);
    const slotStart = earliest(booking.pricing_snapshot).toISOString();
    const token = signCheckInToken(this.env.CHECKIN_TOKEN_SECRET, {
      bookingId: booking.id,
      tenantId: booking.tenant_id,
      slotStart,
      version,
    });
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
    await withCourtBookingTransaction(this.pool, booking.tenant_id, async (client) => {
      const owned = await client.query(
        `SELECT 1 FROM mod_court_booking.court_booking WHERE id = $1 AND buyer_user_id = $2 AND status = 'confirmed' FOR UPDATE`,
        [booking.id, userId],
      );
      if (owned.rows.length === 0) throw new ApiException(404, 'NOT_FOUND');
      await client.query(
        `INSERT INTO mod_court_booking.check_in_token (id, booking_id, version, expires_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (booking_id, version) DO NOTHING`,
        [randomUUID(), booking.id, version, expiresAt],
      );
      await client.query(
        `UPDATE mod_court_booking.court_booking SET check_in_token_version = $2 WHERE id = $1 AND tenant_id = $3`,
        [booking.id, version, booking.tenant_id],
      );
    });
    return { payload: checkInUrl(token) };
  }

  async checkInToken(token: string): Promise<Record<string, unknown>> {
    const claims = verifyCheckInToken(this.env.CHECKIN_TOKEN_SECRET, token);
    if (!claims) throw new ApiException(400, 'CHECKIN_INVALID');
    await this.limits.hit(`court-booking:checkin:${claims.bookingId}`, 10, 60_000, 'RATE_LIMITED');
    const booking = await this.loadBooking(claims.bookingId);
    if (!booking || booking.tenant_id !== claims.tenantId || earliest(booking.pricing_snapshot).toISOString() !== claims.slotStart) {
      throw new ApiException(400, 'CHECKIN_INVALID');
    }
    if (booking.status === 'checked_in') return present(booking);
    if (booking.status !== 'confirmed') throw new ApiException(400, 'CHECKIN_INVALID');
    await this.markCheckedIn(booking, 'qr', claims, null);
    if (booking.order_id) await this.commerce.markOrderFulfilled(booking.order_id);
    return present((await this.loadBooking(booking.id)) ?? booking);
  }

  async staffCheckIn(actor: TenantContext, bookingId: string): Promise<Record<string, unknown>> {
    if (!CHECKIN_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    await this.limits.hit(`court-booking:checkin:${bookingId}`, 10, 60_000, 'RATE_LIMITED');
    const booking = await this.loadBooking(bookingId);
    if (!booking || booking.tenant_id !== actor.tenantId) throw new ApiException(404, 'NOT_FOUND');
    if (booking.status === 'checked_in') return present(booking);
    if (booking.status !== 'confirmed') throw new ApiException(400, 'CHECKIN_INVALID');
    if (!withinCheckInWindow(new Date(), earliest(booking.pricing_snapshot))) throw new ApiException(409, 'CHECKIN_OUTSIDE_WINDOW');
    await this.markCheckedIn(booking, 'staff', null, null);
    if (booking.order_id) await this.commerce.markOrderFulfilled(booking.order_id);
    return present((await this.loadBooking(booking.id)) ?? booking);
  }

  async overrideCheckIn(actor: TenantContext, bookingId: string, reason: string): Promise<Record<string, unknown>> {
    if (!CHECKIN_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    const trimmed = reason.trim();
    if (!trimmed) throw new ApiException(400, 'VALIDATION_FAILED');
    await this.limits.hit(`court-booking:checkin:${bookingId}`, 10, 60_000, 'RATE_LIMITED');
    const booking = await this.loadBooking(bookingId);
    if (!booking || booking.tenant_id !== actor.tenantId) throw new ApiException(404, 'NOT_FOUND');
    if (booking.status === 'checked_in') return present(booking);
    if (booking.status !== 'confirmed') throw new ApiException(400, 'CHECKIN_INVALID');
    await this.markCheckedIn(booking, 'staff', null, { reason: trimmed, membershipId: actor.membershipId, actorId: actor.userId });
    await withTransaction(this.pool, (client) =>
      this.rules.voidStrike(client, booking.tenant_id, 'court_booking', booking.id, { membershipId: actor.membershipId, reason: trimmed }),
    );
    if (booking.order_id) await this.commerce.markOrderFulfilled(booking.order_id);
    return present((await this.loadBooking(booking.id)) ?? booking);
  }

  async savePricing(
    actor: TenantContext,
    locationId: string,
    body: {
      basePriceFenPerHour: number;
      peakMultiplier?: number;
      weekdayPromoMultiplier?: number;
      weekdayPromoStartLocal?: string;
      weekdayPromoEndLocal?: string;
    },
  ): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    const merchant = await this.pool.query<{ type: string }>(`SELECT type FROM core_tenancy.merchant WHERE id = $1`, [actor.tenantId]);
    if (merchant.rows[0]?.type !== 'venue') throw new ApiException(403, 'FORBIDDEN');
    const location = await this.pool.query(`SELECT 1 FROM core_tenancy.location WHERE id = $1 AND tenant_id = $2`, [locationId, actor.tenantId]);
    if ((location.rowCount ?? 0) === 0) throw new ApiException(404, 'LOCATION_NOT_FOUND');
    const peak = body.peakMultiplier === undefined ? DEFAULT_PEAK_MULTIPLIER : multiplierText(body.peakMultiplier);
    const promo = body.weekdayPromoMultiplier === undefined ? DEFAULT_PROMO_MULTIPLIER : multiplierText(body.weekdayPromoMultiplier);
    const start = clockText(body.weekdayPromoStartLocal ?? '09:00');
    const end = clockText(body.weekdayPromoEndLocal ?? '17:00');
    if (!peak || !promo || !start || !end || start >= end) throw new ApiException(400, 'VALIDATION_FAILED');
    await withCourtBookingTransaction(this.pool, actor.tenantId, async (client) => {
      await client.query(
        `INSERT INTO mod_court_booking.venue_pricing
          (id, tenant_id, location_id, base_price_fen_per_hour, peak_multiplier, weekday_promo_multiplier,
           weekday_promo_start_local, weekday_promo_end_local, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
         ON CONFLICT (tenant_id, location_id) DO UPDATE
           SET base_price_fen_per_hour = EXCLUDED.base_price_fen_per_hour,
               peak_multiplier = EXCLUDED.peak_multiplier,
               weekday_promo_multiplier = EXCLUDED.weekday_promo_multiplier,
               weekday_promo_start_local = EXCLUDED.weekday_promo_start_local,
               weekday_promo_end_local = EXCLUDED.weekday_promo_end_local,
               updated_at = now()`,
        [randomUUID(), actor.tenantId, locationId, body.basePriceFenPerHour, peak, promo, start, end],
      );
    });
    return {
      locationId,
      basePriceFenPerHour: body.basePriceFenPerHour,
      peakMultiplier: Number(peak),
      weekdayPromoMultiplier: Number(promo),
      weekdayPromoStartLocal: start.slice(0, 5),
      weekdayPromoEndLocal: end.slice(0, 5),
    };
  }

  private async onOrderPaid(payload: unknown, client: PoolClient): Promise<void> {
    const event = orderPaidSchema.parse(payload);
    for (const line of event.lines) {
      if (line.lineType !== 'court_booking' || !line.refId) continue;
      await this.confirmPaid(event.orderId, event.buyerUserId, line.refId, client);
    }
  }

  private async onOrderCancelled(payload: unknown, client: PoolClient): Promise<void> {
    const event = orderCancelledSchema.parse(payload);
    const booking = await this.loadByOrder(event.orderId);
    if (!booking || booking.status !== 'draft') return;
    await this.scheduling.releaseSlots(event.orderId);
    await client.query(
      `UPDATE mod_court_booking.court_booking
       SET status = 'cancelled', cancelled_at = now()
       WHERE id = $1 AND tenant_id = $2 AND status = 'draft'`,
      [booking.id, booking.tenant_id],
    );
  }

  private async onOrderRefunded(payload: unknown, client: PoolClient): Promise<void> {
    const event = orderRefundedSchema.parse(payload);
    const booking = await this.loadByOrder(event.orderId);
    if (!booking || (booking.status !== 'confirmed' && booking.status !== 'checked_in')) return;
    // The event names the order only: a refund of another line must not cancel this court.
    // Nor may money returned because someone else paid a share of it or bought it.
    const refunded = await client.query(
      `SELECT 1 FROM core_commerce.order_line
       WHERE order_id = $1 AND line_type = 'court_booking' AND ref_id = $2
         AND refunded_fen > (SELECT coalesce(sum(amount_fen), 0) FROM core_commerce.refund
                             WHERE order_id = $1 AND starts_with(request_key, 'courtshare:' || $2 || ':'))`,
      [event.orderId, booking.id],
    );
    if ((refunded.rowCount ?? 0) === 0) return;
    await this.engine.finishRefunded(this.kind, client, booking.id, booking.pricing_snapshot.cancelReason ?? 'order_refunded');
  }

  private async confirmPaid(orderId: string, buyerUserId: string | null, bookingId: string, client: PoolClient): Promise<void> {
    const booking = await this.loadBooking(bookingId);
    if (!booking || booking.buyer_user_id !== buyerUserId) return;
    if (booking.status === 'confirmed' || booking.status === 'checked_in') return;
    if (booking.status !== 'draft') return;
    if (booking.order_id && booking.order_id !== orderId) throw new Error('court booking order mismatch');
    const confirmed = await this.scheduling.confirmSlots(orderId, { type: 'court_booking', id: booking.id }, booking.slot_ids);
    if (confirmed.slotIds.length === 0) {
      const booked = await this.pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM mod_scheduling.slot WHERE id = ANY($1::uuid[]) AND status = 'booked'`,
        [booking.slot_ids],
      );
      if ((booked.rows[0]?.n ?? 0) !== booking.slot_ids.length) throw new Error('court booking slots were not confirmed');
    }
    const updated = await client.query(
      `UPDATE mod_court_booking.court_booking SET status = 'confirmed', order_id = $2
       WHERE id = $1 AND tenant_id = $3 AND status = 'draft'`,
      [booking.id, orderId, booking.tenant_id],
    );
    if ((updated.rowCount ?? 0) === 0) return;
    const startAt = earliest(booking.pricing_snapshot);
    const endAt = latest(booking.pricing_snapshot);
    await this.events.publish(
      'booking.confirmed',
      {
        bookingId: booking.id,
        tenantId: booking.tenant_id,
        buyerUserId: booking.buyer_user_id,
        orderId,
        payMethod: 'online',
        locationId: booking.location_id,
        resourceId: booking.resource_id,
        slotIds: booking.slot_ids,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        sportId: booking.pricing_snapshot.sportId || DEFAULT_SPORT_ID,
        occurredAt: new Date().toISOString(),
      },
      client,
    );
  }

  private async quote(locationId: string, slotIds: string[]): Promise<{ location: LocationRow; slots: SlotQuote[] }> {
    const location = await this.loadLocation(locationId);
    if (!location) throw new ApiException(404, 'LOCATION_NOT_FOUND');
    const loaded = await this.loadSlots(slotIds);
    if (loaded.length !== slotIds.length) throw new ApiException(409, 'SLOT_UNAVAILABLE');
    if (loaded.some((slot) => slot.tenantId !== location.tenant_id || slot.locationId !== location.id || slot.resourceType !== 'court')) {
      throw new ApiException(409, 'SLOT_UNAVAILABLE');
    }
    if (
      !slotsAreContiguous(loaded.map((slot) => ({ resourceId: slot.resourceId, startAt: slot.startAt, endAt: slot.endAt })))
    ) {
      throw new ApiException(400, 'SLOT_NOT_CONTIGUOUS');
    }
    const pricing = await this.loadPricing(location.tenant_id, location.id);
    if (!pricing) throw new ApiException(404, 'NOT_FOUND');
    const slots = [...loaded].sort((left, right) => left.startAt.getTime() - right.startAt.getTime());
    return {
      location,
      slots: slots.map((slot) => {
        const multiplier = slotMultiplier(slot.startAt, pricing);
        const priceFen = slotPriceFen(pricing.basePriceFenPerHour, minutesBetween(slot.startAt, slot.endAt), multiplier);
        return { ...slot, multiplier, priceFen };
      }),
    };
  }

  private async markCheckedIn(
    booking: BookingRow,
    method: 'qr' | 'staff',
    claims: CheckInClaims | null,
    override: { reason: string; membershipId: string; actorId: string } | null,
  ): Promise<void> {
    const checkedInAt = new Date();
    await withCourtBookingTransaction(this.pool, booking.tenant_id, async (client) => {
      const locked = await client.query<{ status: string }>(
        `SELECT status::text AS status FROM mod_court_booking.court_booking WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [booking.id, booking.tenant_id],
      );
      const status = locked.rows[0]?.status;
      if (status === 'checked_in') return;
      if (status !== 'confirmed') throw new ApiException(400, 'CHECKIN_INVALID');
      if (!override && !withinCheckInWindow(checkedInAt, earliest(booking.pricing_snapshot))) {
        throw new ApiException(409, 'CHECKIN_OUTSIDE_WINDOW');
      }
      if (claims) {
        const used = await client.query(
          `UPDATE mod_court_booking.check_in_token
           SET used_at = $3
           WHERE booking_id = $1 AND version = $2 AND used_at IS NULL AND expires_at > $3`,
          [booking.id, claims.version, checkedInAt],
        );
        if ((used.rowCount ?? 0) === 0) throw new ApiException(400, 'CHECKIN_INVALID');
      }
      await client.query(
        `UPDATE mod_court_booking.court_booking
         SET status = 'checked_in', checked_in_at = $2,
             check_in_override = $3, check_in_override_reason = $4, check_in_override_membership_id = $5
         WHERE id = $1 AND tenant_id = $6 AND status = 'confirmed'`,
        [booking.id, checkedInAt, Boolean(override), override?.reason ?? null, override?.membershipId ?? null, booking.tenant_id],
      );
      if (override) {
        await this.audit.append({
          actorType: 'user',
          actorId: override.actorId,
          action: 'court_booking.check_in_override',
          targetType: 'court_booking',
          targetId: booking.id,
          metadata: { reason: override.reason, tenantId: booking.tenant_id, membershipId: override.membershipId },
          client,
        });
      }
      await this.events.publish(
        'booking.checked_in',
        {
          bookingId: booking.id,
          tenantId: booking.tenant_id,
          buyerUserId: booking.buyer_user_id,
          checkedInAt: checkedInAt.toISOString(),
          method,
          occurredAt: checkedInAt.toISOString(),
        },
        client,
      );
    });
  }

  private async bindOrder(booking: BookingRow, orderId: string): Promise<void> {
    await withCourtBookingTransaction(this.pool, booking.tenant_id, async (client) => {
      await client.query(
        `UPDATE mod_court_booking.court_booking SET order_id = $2
         WHERE id = $1 AND tenant_id = $3 AND status = 'draft' AND (order_id IS NULL OR order_id = $2)`,
        [booking.id, orderId, booking.tenant_id],
      );
    });
  }

  private async clearOrder(booking: BookingRow): Promise<void> {
    await withCourtBookingTransaction(this.pool, booking.tenant_id, async (client) => {
      await client.query(
        `UPDATE mod_court_booking.court_booking SET order_id = NULL
         WHERE id = $1 AND tenant_id = $2 AND status = 'draft'`,
        [booking.id, booking.tenant_id],
      );
    });
  }

  private async countHeld(slotIds: string[], orderId: string): Promise<number> {
    const rows = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mod_scheduling.slot
       WHERE id = ANY($1::uuid[]) AND status = 'held' AND hold_order_id = $2`,
      [slotIds, orderId],
    );
    return rows.rows[0]?.n ?? 0;
  }

  private async requireStaff(userId: string, tenantHeader: string | undefined): Promise<TenantContext> {
    const header = tenantHeader?.trim() ?? '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(header)) {
      throw new ApiException(400, 'INVALID_TENANT_HEADER');
    }
    const actor = await this.tenancy.resolveMembership(userId, header);
    if (!actor) throw new ApiException(403, 'NOT_TENANT_MEMBER');
    return actor;
  }

  private async loadLocation(locationId: string): Promise<LocationRow | null> {
    const rows = await this.pool.query<LocationRow>(
      `SELECT l.id, l.tenant_id, l.name, m.type
       FROM core_tenancy.location AS l
       JOIN core_tenancy.merchant AS m ON m.id = l.tenant_id
       WHERE l.id = $1`,
      [locationId],
    );
    return rows.rows[0] ?? null;
  }

  private async loadPricing(tenantId: string, locationId: string): Promise<PricingRule | null> {
    const rows = await this.pool.query<{
      base_price_fen_per_hour: number;
      peak_multiplier: string;
      weekday_promo_multiplier: string;
      weekday_promo_start_local: string;
      weekday_promo_end_local: string;
    }>(
      `SELECT base_price_fen_per_hour, peak_multiplier::text AS peak_multiplier,
              weekday_promo_multiplier::text AS weekday_promo_multiplier,
              weekday_promo_start_local::text AS weekday_promo_start_local,
              weekday_promo_end_local::text AS weekday_promo_end_local
       FROM mod_court_booking.venue_pricing
       WHERE tenant_id = $1 AND location_id = $2`,
      [tenantId, locationId],
    );
    const row = rows.rows[0];
    if (!row) return null;
    return {
      basePriceFenPerHour: row.base_price_fen_per_hour,
      peakMultiplier: row.peak_multiplier,
      weekdayPromoMultiplier: row.weekday_promo_multiplier,
      weekdayPromoStartLocal: row.weekday_promo_start_local,
      weekdayPromoEndLocal: row.weekday_promo_end_local,
    };
  }

  private async loadSlots(slotIds: string[]): Promise<Omit<SlotQuote, 'priceFen' | 'multiplier'>[]> {
    const rows = await this.pool.query<{
      id: string;
      tenant_id: string;
      resource_id: string;
      location_id: string;
      resource_name: string;
      sport_id: string | null;
      resource_type: string;
      start_at: Date;
      end_at: Date;
      status: string;
      display_index: number;
      booking_ref_id: string | null;
    }>(
      `SELECT s.id, s.tenant_id, s.resource_id, r.location_id, r.name AS resource_name, r.sport_id,
              r.type::text AS resource_type, s.start_at, s.end_at, s.status::text AS status, r.display_index,
              s.booking_ref->>'id' AS booking_ref_id
       FROM mod_scheduling.slot AS s
       JOIN mod_scheduling.resource AS r ON r.id = s.resource_id
       WHERE s.id = ANY($1::uuid[])`,
      [slotIds],
    );
    return rows.rows.map((row) => ({
      id: row.id,
      tenantId: row.tenant_id,
      resourceId: row.resource_id,
      locationId: row.location_id,
      resourceName: row.resource_name,
      sportId: row.sport_id,
      resourceType: row.resource_type,
      startAt: row.start_at,
      endAt: row.end_at,
      status: row.status,
      displayIndex: row.display_index,
      bookingRefId: row.booking_ref_id,
    }));
  }

  private async loadBooking(id: string): Promise<BookingRow | null> {
    const rows = await this.pool.query<BookingRow>(`SELECT ${BOOKING_ROW} FROM mod_court_booking.court_booking WHERE id = $1`, [id]);
    return rows.rows[0] ?? null;
  }

  private async loadByOrder(orderId: string): Promise<BookingRow | null> {
    const rows = await this.pool.query<BookingRow>(`SELECT ${BOOKING_ROW} FROM mod_court_booking.court_booking WHERE order_id = $1`, [
      orderId,
    ]);
    return rows.rows[0] ?? null;
  }

  private async presentById(id: string): Promise<Record<string, unknown>> {
    const booking = await this.loadBooking(id);
    if (!booking) throw new ApiException(404, 'NOT_FOUND');
    return present(booking);
  }

  private async quoteCourt(locationId: string, slotIds: string[]): Promise<CourtQuote> {
    if (new Set(slotIds).size !== slotIds.length) throw new ApiException(400, 'VALIDATION_FAILED');
    const quoted = await this.quote(locationId, slotIds);
    const snapshot = snapshotOf(quoted.location, quoted.slots);
    return {
      tenantId: quoted.location.tenant_id,
      locationId: quoted.location.id,
      sportId: snapshot.sportId,
      slotIds: quoted.slots.map((slot) => slot.id),
      slots: quoted.slots.map((slot) => ({ id: slot.id, status: slot.status, bookingRefId: slot.bookingRefId ?? null })),
      startAt: earliest(snapshot),
      endAt: latest(snapshot),
      totalFen: snapshot.totalFen,
      location: quoted.location,
      lines: quoted.slots,
    };
  }

  private usage(): BookingUsageSource {
    return {
      refType: 'court_booking',
      countOnDay: async (input) => {
        const rows = await this.pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM mod_court_booking.court_booking AS b
           WHERE b.tenant_id = $1 AND b.location_id = $2 AND b.buyer_user_id = $3 AND b.channel = 'app'
             AND (b.start_at AT TIME ZONE 'Asia/Shanghai')::date = $4::date
             AND b.id IS DISTINCT FROM $5::uuid
             AND (
               b.status IN ('confirmed', 'checked_in')
               OR (b.status = 'draft' AND EXISTS (
                 SELECT 1 FROM mod_scheduling.slot AS s WHERE s.hold_order_id = b.order_id AND s.status = 'held'
               ))
             )`,
          [input.tenantId, input.locationId, input.userId, input.localDate, input.excludeId ?? null],
        );
        return rows.rows[0]?.n ?? 0;
      },
      attendedDays: async (since) => {
        const rows = await this.pool.query<{ location_id: string; local_date: string }>(
          `SELECT DISTINCT location_id, to_char(start_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS local_date
           FROM mod_court_booking.court_booking
           WHERE status = 'checked_in' AND start_at >= $1 AND location_id IS NOT NULL`,
          [since],
        );
        return rows.rows.map((row) => ({ locationId: row.location_id, localDate: row.local_date }));
      },
      noShowCandidates: async (endedAfter, endedBefore, attended) => {
        const rows = await this.pool.query<{ tenant_id: string; location_id: string; buyer_user_id: string; id: string; end_at: Date }>(
          `SELECT b.tenant_id, b.location_id, b.buyer_user_id, b.id, b.end_at
           FROM mod_court_booking.court_booking AS b
           WHERE b.channel = 'app' AND b.status = 'confirmed' AND b.buyer_user_id IS NOT NULL
             AND b.waived_at IS NULL AND NOT b.refund_authorized AND b.end_at > $1 AND b.end_at <= $2
             AND b.created_at >= (SELECT started_at FROM mod_scheduling.no_show_epoch)
             AND NOT EXISTS (SELECT 1 FROM mod_scheduling.no_show AS n WHERE n.ref_type = 'court_booking' AND n.ref_id = b.id)
             AND (b.location_id, (b.start_at AT TIME ZONE 'Asia/Shanghai')::date) IN (SELECT * FROM unnest($3::uuid[], $4::date[]))
           ORDER BY b.end_at LIMIT 500`,
          [endedAfter, endedBefore, attended.map((day) => day.locationId), attended.map((day) => day.localDate)],
        );
        return rows.rows.map((row) => ({
          tenantId: row.tenant_id,
          locationId: row.location_id,
          userId: row.buyer_user_id,
          refType: 'court_booking' as const,
          refId: row.id,
          endAt: row.end_at,
        }));
      },
    };
  }

  /** How the shared booking engine reads and writes court bookings. */
  private readonly kind: BookingKind<CourtQuote> = {
    refType: 'court_booking',
    rlsRole: 'mod_court_booking_rls',
    table: 'mod_court_booking.court_booking',
    refundOrderLineType: 'court_booking',
    payMethods: ['member_card'],
    deskRefundsOrder: true,
    deskCutoffApplies: true,
    staffCancelRoles: STAFF_CANCEL_ROLES,
    sameLengthKeepsPrice: false,
    cancelReason: (staff, free) => (staff ? 'venue_cancelled' : free ? 'user_within_policy' : 'user_forfeit'),
    load: async (id) => {
      if (!UUID_PATTERN.test(id)) return null;
      const rows = await this.pool.query<BookingRecord>(
        `SELECT ${BOOKING_COLUMNS}, NULL::uuid AS "memberId", payer_user_id AS "payerUserId"
         FROM mod_court_booking.court_booking WHERE id = $1`,
        [id],
      );
      return rows.rows[0] ?? null;
    },
    quoteMove: (booking, slotIds) => this.quoteCourt(booking.locationId, slotIds),
    lineText: (quote) => ({
      subtitle: courtSubtitle(quote.lines[0]?.resourceName ?? '', quote.startAt, quote.endAt),
      metadata: { slotIds: quote.slotIds, resourceId: quote.lines[0]?.resourceId },
    }),
    insert: async (client, quote, booking) => {
      const snapshot = snapshotOf(quote.location, quote.lines);
      await client.query(
        `INSERT INTO mod_court_booking.court_booking
          (id, tenant_id, location_id, buyer_user_id, status, slot_ids, resource_id, total_fen, pricing_snapshot,
           pay_method, channel, cancel_cutoff_hours, start_at, end_at, idempotency_key, request_hash)
         VALUES ($1, $2, $3, $4, 'confirmed', $5::uuid[], $6, $7, $8::jsonb, $9, 'app', $10, $11, $12, $13, $14)`,
        [
          booking.id,
          quote.tenantId,
          quote.locationId,
          booking.userId,
          quote.slotIds,
          quote.lines[0]?.resourceId,
          quote.totalFen,
          JSON.stringify(snapshot),
          booking.payMethod,
          booking.cancelCutoffHours,
          quote.startAt,
          quote.endAt,
          booking.idempotencyKey,
          booking.requestHash,
        ],
      );
    },
    applyMove: async (client, booking, quote, totalFen) => {
      const moved = quote as CourtQuote;
      const snapshot = { ...snapshotOf(moved.location, moved.lines), totalFen };
      await client.query(`UPDATE mod_court_booking.court_booking SET resource_id = $2, pricing_snapshot = $3::jsonb WHERE id = $1`, [
        booking.id,
        moved.lines[0]?.resourceId,
        JSON.stringify(snapshot),
      ]);
    },
    noteReason: async (client, bookingId, reason) => {
      await client.query(
        `UPDATE mod_court_booking.court_booking
         SET pricing_snapshot = jsonb_set(pricing_snapshot, '{cancelReason}', to_jsonb($2::text), true)
         WHERE id = $1`,
        [bookingId, reason],
      );
    },
    markCancelled: async (client, bookingId, reason) => {
      await client.query(
        `UPDATE mod_court_booking.court_booking
         SET status = 'cancelled', cancelled_at = now(),
             pricing_snapshot = jsonb_set(pricing_snapshot, '{cancelReason}', to_jsonb($2::text), true)
         WHERE id = $1 AND status IN ('confirmed', 'checked_in')`,
        [bookingId, reason],
      );
    },
    publishConfirmed: async (client, booking) => {
      const row = await client.query<{ resource_id: string; pricing_snapshot: PricingSnapshot }>(
        `SELECT resource_id, pricing_snapshot FROM mod_court_booking.court_booking WHERE id = $1`,
        [booking.id],
      );
      await this.events.publish(
        'booking.confirmed',
        {
          bookingId: booking.id,
          tenantId: booking.tenantId,
          buyerUserId: booking.buyerUserId,
          orderId: null,
          payMethod: booking.payMethod,
          locationId: booking.locationId,
          resourceId: row.rows[0]?.resource_id,
          slotIds: booking.slotIds,
          startAt: booking.startAt.toISOString(),
          endAt: booking.endAt.toISOString(),
          sportId: row.rows[0]?.pricing_snapshot.sportId || DEFAULT_SPORT_ID,
          occurredAt: new Date().toISOString(),
        },
        client,
      );
    },
    publishChanged: async (client, before, after, changedBy) => {
      await this.events.publish(
        'booking.changed',
        {
          bookingId: after.id,
          tenantId: after.tenantId,
          buyerUserId: after.buyerUserId,
          locationId: after.locationId,
          previousStartAt: before.startAt.toISOString(),
          previousEndAt: before.endAt.toISOString(),
          startAt: after.startAt.toISOString(),
          endAt: after.endAt.toISOString(),
          changedBy,
          occurredAt: new Date().toISOString(),
        },
        client,
      );
    },
    publishCancelled: async (client, booking, info) => {
      await this.events.publish(
        'booking.cancelled',
        {
          bookingId: booking.id,
          tenantId: booking.tenantId,
          reason: info.reason,
          refundRequested: info.refundRequested,
          buyerUserId: booking.buyerUserId,
          startAt: booking.startAt.toISOString(),
          payMethod: booking.payMethod,
          forfeited: info.forfeited,
          occurredAt: new Date().toISOString(),
        },
        client,
      );
      await endShares(this.events, client, booking, info.forfeited, info.reason === 'venue_cancelled');
    },
    assertMovable: assertUnshared,
    forfeitBlocker,
    waived: (client, booking) => endShares(this.events, client, booking, false),
  };

  private async courtAvailability(
    _context: AdvisorToolContext,
    args: Record<string, unknown>,
  ): Promise<{ available: boolean; freeSlots: number }> {
    const locationId = typeof args.locationId === 'string' ? args.locationId : '';
    const date = typeof args.date === 'string' ? args.date : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(locationId) || !isRealDate(date)) {
      return { available: false, freeSlots: 0 };
    }
    const start = new Date(`${date}T00:00:00+08:00`);
    const end = new Date(`${addCalendarDays(date, 1)}T00:00:00+08:00`);
    const rows = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM mod_scheduling.slot AS s
       JOIN mod_scheduling.resource AS r ON r.id = s.resource_id
       WHERE r.location_id = $1 AND r.type = 'court' AND r.status = 'active'
         AND s.status = 'free' AND s.start_at >= $2 AND s.start_at < $3`,
      [locationId, start, end],
    );
    const freeSlots = rows.rows[0]?.n ?? 0;
    return { available: freeSlots > 0, freeSlots };
  }
}

function snapshotOf(location: LocationRow, slots: SlotQuote[]): PricingSnapshot {
  const lines = slots.map((slot) => ({
    slotId: slot.id,
    startAt: slot.startAt.toISOString(),
    endAt: slot.endAt.toISOString(),
    multiplier: slot.multiplier,
    priceFen: slot.priceFen,
  }));
  return {
    locationName: location.name,
    resourceName: slots[0]?.resourceName ?? '',
    sportId: slots[0]?.sportId || DEFAULT_SPORT_ID,
    lines,
    totalFen: lines.reduce((sum, line) => sum + line.priceFen, 0),
  };
}

function present(booking: BookingRow): Record<string, unknown> {
  const start = earliest(booking.pricing_snapshot);
  const end = latest(booking.pricing_snapshot);
  return {
    id: booking.id,
    tenantId: booking.tenant_id,
    locationId: booking.location_id,
    buyerUserId: booking.buyer_user_id,
    // After a transfer the order is the seller's.
    orderId: booking.payer_user_id ? null : booking.order_id,
    transferred: booking.payer_user_id !== null,
    status: booking.status,
    slotIds: booking.slot_ids,
    resourceId: booking.resource_id,
    totalFen: booking.total_fen,
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    sportId: booking.pricing_snapshot.sportId || DEFAULT_SPORT_ID,
    pricingSnapshot: {
      locationName: booking.pricing_snapshot.locationName,
      resourceName: booking.pricing_snapshot.resourceName,
      sportId: booking.pricing_snapshot.sportId,
      lines: booking.pricing_snapshot.lines,
      totalFen: booking.pricing_snapshot.totalFen,
    },
    cancelledAt: booking.cancelled_at ? new Date(booking.cancelled_at).toISOString() : null,
    checkedInAt: booking.checked_in_at ? new Date(booking.checked_in_at).toISOString() : null,
    checkInOverride: booking.check_in_override,
    checkInOverrideReason: booking.check_in_override_reason,
    payMethod: booking.pay_method,
    channel: booking.channel,
    cancelCutoffHours: booking.cancel_cutoff_hours,
    freeCancelUntil: freeCancelUntil(start, booking.cancel_cutoff_hours).toISOString(),
    forfeitedAt: booking.forfeited_at?.toISOString() ?? null,
    waivedAt: booking.waived_at?.toISOString() ?? null,
  };
}

function earliest(snapshot: PricingSnapshot): Date {
  const times = snapshot.lines.map((line) => new Date(line.startAt).getTime());
  return new Date(Math.min(...times));
}

function latest(snapshot: PricingSnapshot): Date {
  const times = snapshot.lines.map((line) => new Date(line.endAt).getTime());
  return new Date(Math.max(...times));
}

function minutesBetween(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 60_000);
}

function expired(createdAt: Date): boolean {
  return Date.now() > new Date(createdAt).getTime() + HOLD_TTL_SECONDS * 1000;
}
