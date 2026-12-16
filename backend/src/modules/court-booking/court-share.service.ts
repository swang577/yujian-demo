import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { orderPaidSchema } from '../../contracts/events/platform';
import { CommerceService } from '../../core/commerce/commerce.service';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { withRlsRole } from '../../core/kernel/db/rls';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import {
  ExtensionRegistry,
  type CheckoutHoldContext,
  type CheckoutPriceInput,
  type CheckoutPricedLine,
  type StoredValueProvider,
} from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { ageYears } from '../../core/profiles/age';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import { BookingRulesService } from '../scheduling/booking-rules.service';
import { freeCancelUntil, isFreeToCancel } from '../scheduling/booking-terms';
import { courtSubtitle, HOLD_TTL_SECONDS } from './court-booking.policy';
import { publishMoneyDue } from './court-share.ledger';
import { ADULT_AGE, SHARE_LINE_TYPE, shareFen, TRANSFER_LINE_TYPE } from './court-share.policy';

const ROLE = 'mod_court_booking_rls';
const SWEEP_INTERVAL_MS = 60_000;
const STAFF_ROLES = new Set(['owner', 'manager', 'front_desk']);

type Method = 'online' | 'member_card';

interface Booking {
  id: string;
  tenantId: string;
  locationId: string;
  buyerUserId: string | null;
  payerUserId: string | null;
  orderId: string | null;
  status: string;
  payMethod: string;
  channel: string;
  cancelCutoffHours: number;
  startAt: Date;
  endAt: Date;
  totalFen: number;
  refundAuthorized: boolean;
  waivedAt: Date | null;
  forfeitedAt: Date | null;
  partySize: number | null;
  places: number | null;
  shareFen: number | null;
  listPriceFen: number | null;
  transferredAt: Date | null;
  locationName: string;
  resourceName: string;
}

interface Share {
  id: string;
  tenantId: string;
  bookingId: string;
  kind: 'share' | 'transfer';
  userId: string;
  memberId: string | null;
  amountFen: number;
  payMethod: Method;
  orderId: string | null;
  status: string;
  payout: string;
  requestHash: string;
  expiresAt: Date;
}

const BOOKING = `b.id, b.tenant_id AS "tenantId", b.location_id AS "locationId", b.buyer_user_id AS "buyerUserId",
  b.payer_user_id AS "payerUserId", b.order_id AS "orderId", b.status::text AS status, b.pay_method AS "payMethod", b.channel,
  b.cancel_cutoff_hours AS "cancelCutoffHours", b.start_at AS "startAt", b.end_at AS "endAt", b.total_fen AS "totalFen",
  b.refund_authorized AS "refundAuthorized", b.waived_at AS "waivedAt", b.forfeited_at AS "forfeitedAt",
  b.share_party_size AS "partySize", b.share_places AS places, b.share_fen AS "shareFen", b.list_price_fen AS "listPriceFen",
  b.transferred_at AS "transferredAt", b.pricing_snapshot->>'locationName' AS "locationName",
  b.pricing_snapshot->>'resourceName' AS "resourceName"`;

const SHARE = `id, tenant_id AS "tenantId", booking_id AS "bookingId", kind, user_id AS "userId", member_id AS "memberId",
  amount_fen AS "amountFen", pay_method AS "payMethod", order_id AS "orderId", status, payout, request_hash AS "requestHash",
  expires_at AS "expiresAt"`;

/** Places that are taken: paid, forfeited by leaving late, or still being paid for. */
const TAKEN = `kind = 'share' AND (status IN ('paid', 'left') OR (status = 'pending' AND expires_at > now()))`;

/**
 * Sharing and transferring a booking that is already paid. No money moves between users: a joiner or buyer pays the
 * platform, and the same amount is refunded to whoever paid for the booking. Every decision is made under the booking
 * row lock; refunds to an original payment are sent after commit, keyed so a repeat cannot send twice.
 */
@Injectable()
export class CourtShareService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(CourtShareService.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(CommerceService) private readonly commerce: CommerceService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(BookingRulesService) private readonly rules: BookingRulesService,
  ) {}

  onModuleInit(): void {
    this.extensions.registerDataExport({ moduleId: 'court-booking', exportForUser: (userId) => this.mine(userId) });
    this.events.subscribe({
      id: 'court-booking.share-paid',
      moduleId: 'court-booking',
      event: 'order.paid',
      handle: async (payload, _event, client) => {
        const event = orderPaidSchema.parse(payload);
        for (const line of event.lines) {
          if ((line.lineType !== SHARE_LINE_TYPE && line.lineType !== TRANSFER_LINE_TYPE) || !line.refId) continue;
          await this.onPaid(client as PoolClient, line.refId, event.orderId);
        }
      },
    });
    this.events.subscribe({
      id: 'court-booking.money-due',
      moduleId: 'court-booking',
      event: 'court_share.money_due',
      handle: async (payload) => {
        await this.settle((payload as { bookingId: string }).bookingId);
      },
    });
    this.events.subscribe({
      id: 'court-booking.share-account-deleted',
      moduleId: 'court-booking',
      event: 'identity.account_deleted',
      handle: async (payload, _event, client) => {
        const { userId } = payload as { userId: string };
        const db = client as PoolClient;
        await db.query(`UPDATE mod_court_booking.court_booking SET share_places = NULL, list_price_fen = NULL WHERE buyer_user_id = $1`, [userId]);
        await db.query(`UPDATE mod_court_booking.court_share SET status = 'withdrawn', ended_at = now() WHERE user_id = $1 AND status = 'pending'`, [
          userId,
        ]);
        await this.leaveForClosedAccount(db, userId);
      },
    });
  }

  onApplicationBootstrap(): void {
    if (this.env.APP_ENV === 'test') return;
    this.timer = setInterval(() => {
      // The message only: a failed tick must not put row data in the log.
      void this.sweep().catch(() => this.logger.error('court share sweep failed'));
    }, SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ---- organiser

  async openSharing(userId: string, bookingId: string, input: { partySize: number; places: number }): Promise<Record<string, unknown>> {
    await this.assertAdult(userId);
    await this.locked(bookingId, async (client, booking) => {
      await this.assertOwnerEligible(client, booking, userId);
      if (booking.listPriceFen !== null) throw new ApiException(409, 'BOOKING_SHARED');
      const taken = await this.taken(client, bookingId);
      // While anyone holds a place its price stays what it was.
      if (taken > 0 && booking.partySize !== input.partySize) throw new ApiException(409, 'BOOKING_SHARED');
      if (input.places < taken) throw new ApiException(409, 'SHARE_FULL');
      const share = taken > 0 ? (booking.shareFen as number) : shareFen(await this.paidFen(client, booking), input.partySize);
      if (share < 1) throw new ApiException(409, 'SHARE_NOT_ELIGIBLE');
      await this.asCourt(client, booking.tenantId, () =>
        client.query(`UPDATE mod_court_booking.court_booking SET share_party_size = $2, share_places = $3, share_fen = $4 WHERE id = $1`, [
          bookingId,
          input.partySize,
          input.places,
          share,
        ]),
      );
    });
    return this.sharing(userId, bookingId);
  }

  async closeSharing(userId: string, bookingId: string): Promise<Record<string, unknown>> {
    await this.locked(bookingId, async (client, booking) => {
      if (booking.buyerUserId !== userId) throw new ApiException(404, 'NOT_FOUND');
      await this.asCourt(client, booking.tenantId, () =>
        client.query(`UPDATE mod_court_booking.court_booking SET share_places = NULL WHERE id = $1`, [bookingId]),
      );
    });
    return this.sharing(userId, bookingId);
  }

  async list(userId: string, bookingId: string, priceFen: number): Promise<Record<string, unknown>> {
    await this.assertAdult(userId);
    await this.locked(bookingId, async (client, booking) => {
      await this.assertOwnerEligible(client, booking, userId);
      if ((await this.taken(client, bookingId)) > 0) throw new ApiException(409, 'BOOKING_SHARED');
      // Never above what was paid for it.
      if (priceFen > Math.min(booking.totalFen, await this.paidFen(client, booking))) throw new ApiException(400, 'VALIDATION_FAILED');
      await this.asCourt(client, booking.tenantId, () =>
        client.query(`UPDATE mod_court_booking.court_booking SET list_price_fen = $2, share_places = NULL WHERE id = $1`, [bookingId, priceFen]),
      );
    });
    return this.sharing(userId, bookingId);
  }

  async withdraw(userId: string, bookingId: string): Promise<Record<string, unknown>> {
    await this.locked(bookingId, async (client, booking) => {
      if (booking.buyerUserId !== userId) throw new ApiException(404, 'NOT_FOUND');
      await this.asCourt(client, booking.tenantId, () =>
        client.query(`UPDATE mod_court_booking.court_booking SET list_price_fen = NULL WHERE id = $1`, [bookingId]),
      );
    });
    return this.sharing(userId, bookingId);
  }

  async sharing(userId: string, bookingId: string, tenantHeader?: string): Promise<Record<string, unknown>> {
    const booking = await this.load(this.pool, bookingId);
    if (!booking) throw new ApiException(404, 'NOT_FOUND');
    let staff = false;
    if (tenantHeader) {
      const actor = await this.tenancy.resolveMembership(userId, tenantHeader);
      if (!actor || actor.tenantId !== booking.tenantId || !STAFF_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
      staff = true;
    } else if (booking.buyerUserId !== userId) {
      throw new ApiException(404, 'NOT_FOUND');
    }
    const shares = await this.pool.query<Share>(`SELECT ${SHARE} FROM mod_court_booking.court_share WHERE booking_id = $1 ORDER BY created_at, id`, [
      bookingId,
    ]);
    const sum = (states: string[]) =>
      shares.rows.filter((row) => states.includes(row.payout)).reduce((total, row) => total + row.amountFen, 0);
    const taken = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mod_court_booking.court_share WHERE booking_id = $1 AND ${TAKEN}`,
      [bookingId],
    );
    return {
      bookingId,
      sharing: {
        open: booking.places !== null,
        partySize: booking.partySize,
        places: booking.places,
        shareFen: booking.shareFen,
        taken: taken.rows[0]?.n ?? 0,
        returnedFen: sum(['returned']),
        awaitingReturnFen: sum(['held', 'sending']),
        returnDueAt: freeCancelUntil(booking.startAt, booking.cancelCutoffHours).toISOString(),
      },
      listing: booking.listPriceFen === null ? null : { priceFen: booking.listPriceFen },
      transferredAt: booking.transferredAt?.toISOString() ?? null,
      // A buyer sees nothing of the seller's side; staff see everything.
      participants: (staff || booking.payerUserId === null ? shares.rows : []).map((row) => ({ id: row.id, kind: row.kind, status: row.status, amountFen: row.amountFen, forChild: row.memberId !== null })),
    };
  }

  // ---- joiners and buyers

  async join(
    userId: string,
    bookingId: string,
    rawKey: string,
    input: { payMethod: Method; memberId?: string; expectedShareFen: number; acknowledgeForfeit?: boolean },
  ): Promise<Record<string, unknown>> {
    const key = idempotencyKey(rawKey);
    const hash = digest(['share', bookingId, input.payMethod, input.memberId ?? null, input.expectedShareFen]);
    await this.assertAdult(userId);
    if (input.memberId) await this.assertOwnMember(userId, input.memberId);
    await this.limits.hit(`court-booking:share:${userId}`, 30, 60 * 60 * 1000, 'RATE_LIMITED');
    const shareId = await this.locked(bookingId, async (client, booking) => {
      const replay = await this.replayed(client, userId, key, hash);
      if (replay) return replay;
      await this.tenancy.assertOperational(booking.tenantId);
      if (booking.buyerUserId === userId) throw new ApiException(409, 'SHARE_UNAVAILABLE');
      if (booking.places === null || !live(booking)) throw new ApiException(409, 'SHARE_UNAVAILABLE');
      if (input.expectedShareFen !== booking.shareFen) throw new ApiException(409, 'PRICE_CHANGED');
      this.acknowledge(booking, input.acknowledgeForfeit);
      await this.lapseExpired(client, booking);
      if (await this.holdsPlace(client, bookingId, userId, input.memberId ?? null)) throw new ApiException(409, 'SHARE_ALREADY_JOINED');
      if ((await this.taken(client, bookingId)) >= booking.places) throw new ApiException(409, 'SHARE_FULL');
      if (booking.shareFen > (await this.availableFen(client, booking))) throw new ApiException(409, 'SHARE_UNAVAILABLE');
      const share = await this.insert(client, booking, {
        kind: 'share',
        userId,
        memberId: input.memberId ?? null,
        amountFen: booking.shareFen,
        payMethod: input.payMethod,
        key,
        hash,
      });
      if (input.payMethod === 'member_card') {
        await this.charge(client, share);
        await this.activateShare(client, booking, share);
      }
      return share.id;
    });
    return this.present(userId, shareId);
  }

  async buy(
    userId: string,
    bookingId: string,
    rawKey: string,
    input: { payMethod: Method; expectedPriceFen: number; acknowledgeForfeit?: boolean },
  ): Promise<Record<string, unknown>> {
    const key = idempotencyKey(rawKey);
    const hash = digest(['transfer', bookingId, input.payMethod, input.expectedPriceFen]);
    await this.assertAdult(userId);
    await this.limits.hit(`court-booking:share:${userId}`, 30, 60 * 60 * 1000, 'RATE_LIMITED');
    const shareId = await this.rules.withBookerLock(userId, () =>
      this.locked(bookingId, async (client, booking) => {
        const replay = await this.replayed(client, userId, key, hash);
        if (replay) return replay;
        await this.tenancy.assertOperational(booking.tenantId);
        if (booking.buyerUserId === userId || booking.listPriceFen === null || !live(booking)) {
          throw new ApiException(409, 'TRANSFER_UNAVAILABLE');
        }
        if (input.expectedPriceFen !== booking.listPriceFen) throw new ApiException(409, 'PRICE_CHANGED');
        this.acknowledge(booking, input.acknowledgeForfeit);
        await this.lapseExpired(client, booking);
        const pending = await client.query(
          `SELECT 1 FROM mod_court_booking.court_share WHERE booking_id = $1 AND kind = 'transfer' AND status = 'pending'`,
          [bookingId],
        );
        if (pending.rows.length > 0) throw new ApiException(409, 'TRANSFER_UNAVAILABLE');
        await this.assertMayOwn(booking, userId);
        if (booking.listPriceFen > (await this.availableFen(client, booking))) throw new ApiException(409, 'TRANSFER_UNAVAILABLE');
        const share = await this.insert(client, booking, {
          kind: 'transfer',
          userId,
          memberId: null,
          amountFen: booking.listPriceFen,
          payMethod: input.payMethod,
          key,
          hash,
        });
        if (input.payMethod === 'member_card') {
          await this.charge(client, share);
          await this.completeTransfer(client, booking, share);
        }
        return share.id;
      }),
    );
    return this.present(userId, shareId);
  }

  async leave(userId: string, shareId: string, acknowledgeForfeit: boolean): Promise<Record<string, unknown>> {
    const found = await this.share(this.pool, shareId);
    if (!found || found.userId !== userId) throw new ApiException(404, 'NOT_FOUND');
    const unpaidOrder = await this.locked(found.bookingId, async (client, booking) => {
      const share = (await this.share(client, shareId, true)) as Share;
      if (share.status === 'pending') {
        await this.setStatus(client, booking, share, 'withdrawn');
        return share.orderId;
      }
      if (share.status !== 'paid') return null;
      // Buying a booking is owning it: it is given up by cancelling the booking.
      if (share.kind === 'transfer' || booking.status !== 'confirmed' || booking.startAt.getTime() <= Date.now()) {
        throw new ApiException(409, 'CANCEL_NOT_REFUNDABLE');
      }
      // In time nothing has gone to the organiser yet; late, the share stays theirs and the place stays used.
      if (mayTakeBack(booking, share)) {
        await this.takeBack(client, booking, share);
        return null;
      }
      if (!acknowledgeForfeit) throw new ApiException(409, 'ACKNOWLEDGE_REQUIRED');
      await this.asCourt(client, booking.tenantId, async () => {
        await client.query(`UPDATE mod_court_booking.court_share SET status = 'left', ended_at = now() WHERE id = $1`, [share.id]);
        await this.publishEnded(client, booking, share, 'left', false);
      });
      return null;
    });
    // The place is already free; an order that will not cancel now is refunded if it is ever paid.
    if (unpaidOrder) await this.commerce.cancelOrder(userId, unpaidOrder).catch(() => undefined);
    await this.settle(found.bookingId);
    return this.present(userId, shareId);
  }

  /**
   * A joiner who can no longer sign in cannot leave in time, so it is done for them: the money goes back to where it
   * came from and the place reopens. After the cutoff it stays forfeited like anyone else's.
   */
  private async leaveForClosedAccount(client: PoolClient, userId: string): Promise<void> {
    const rows = await client.query<{ id: string; booking_id: string }>(
      `SELECT id, booking_id FROM mod_court_booking.court_share
       WHERE user_id = $1 AND kind = 'share' AND status = 'paid' ORDER BY booking_id, id`,
      [userId],
    );
    for (const row of rows.rows) {
      const booking = (await this.load(client, row.booking_id, true)) as Booking;
      const share = (await this.share(client, row.id, true)) as Share;
      if (booking.status === 'confirmed' && share.status === 'paid' && mayTakeBack(booking, share)) {
        await this.takeBack(client, booking, share);
      }
    }
  }

  private async takeBack(client: PoolClient, booking: Booking, share: Share): Promise<void> {
    await this.asCourt(client, booking.tenantId, async () => {
      await client.query(`UPDATE mod_court_booking.court_share SET status = 'refund_due', payout = 'void', ended_at = now() WHERE id = $1`, [
        share.id,
      ]);
      await this.publishEnded(client, booking, share, 'left', true);
      await publishMoneyDue(this.events, client, booking);
    });
  }

  async mine(userId: string): Promise<{ shares: Record<string, unknown>[] }> {
    const rows = await this.pool.query<{ id: string }>(
      `SELECT id FROM mod_court_booking.court_share WHERE user_id = $1 ORDER BY created_at DESC, id LIMIT 100`,
      [userId],
    );
    const shares: Record<string, unknown>[] = [];
    for (const row of rows.rows) shares.push(await this.present(userId, row.id));
    return { shares };
  }

  // ---- public

  async browseSharing(locationId: string): Promise<{ bookings: Record<string, unknown>[] }> {
    const rows = await this.pool.query<Booking & { taken: number }>(
      `SELECT ${BOOKING}, t.taken FROM mod_court_booking.court_booking AS b
       CROSS JOIN LATERAL (SELECT count(*)::int AS taken FROM mod_court_booking.court_share WHERE booking_id = b.id AND ${TAKEN}) AS t
       WHERE b.location_id = $1 AND b.share_places > t.taken AND b.status = 'confirmed' AND NOT b.refund_authorized AND b.start_at > now()
       ORDER BY b.start_at, b.id LIMIT 100`,
      [locationId],
    );
    return { bookings: rows.rows.map((row) => ({ ...summary(row), shareFen: row.shareFen, placesLeft: (row.places as number) - row.taken })) };
  }

  async browseListings(locationId: string): Promise<{ bookings: Record<string, unknown>[] }> {
    const rows = await this.pool.query<Booking>(
      `SELECT ${BOOKING} FROM mod_court_booking.court_booking AS b
       WHERE b.location_id = $1 AND b.list_price_fen IS NOT NULL AND b.status = 'confirmed' AND NOT b.refund_authorized
         AND b.start_at > now()
       ORDER BY b.start_at, b.id LIMIT 100`,
      [locationId],
    );
    return { bookings: rows.rows.map((row) => ({ ...summary(row), priceFen: row.listPriceFen, originalFen: row.totalFen })) };
  }

  // ---- order lines

  async priceLine(kind: 'share' | 'transfer', input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    const share = input.refId ? await this.share(this.pool, input.refId) : null;
    if (
      !share ||
      input.quantity !== 1 ||
      share.kind !== kind ||
      share.userId !== input.buyerUserId ||
      share.payMethod !== 'online' ||
      share.status !== 'pending' ||
      share.orderId !== null ||
      share.expiresAt.getTime() <= Date.now()
    ) {
      throw new Error('court share is missing');
    }
    const booking = (await this.load(this.pool, share.bookingId)) as Booking;
    if (!live(booking)) throw new Error('court booking is no longer open');
    return {
      unitPriceFen: share.amountFen,
      title: `${kind === 'share' ? '拼场' : '场地转让'} · ${booking.locationName}`,
      subtitle: courtSubtitle(booking.resourceName, booking.startAt, booking.endAt),
      displayStatus: { key: 'court.share_paid', zh: '已支付', en: 'Paid' },
      autoFulfill: false,
      holdTtlSeconds: HOLD_TTL_SECONDS,
      refType: kind === 'share' ? SHARE_LINE_TYPE : TRANSFER_LINE_TYPE,
      refId: share.id,
      memberId: share.memberId,
      metadata: { bookingId: share.bookingId, tenantId: share.tenantId, locationId: booking.locationId },
    };
  }

  async holdLine(kind: 'share' | 'transfer', refId: string, context: CheckoutHoldContext | undefined): Promise<void> {
    if (!context) throw new ApiException(409, 'HOLD_FAILED');
    const held = await this.pool.query(
      `UPDATE mod_court_booking.court_share SET order_id = $2, expires_at = $3
       WHERE id = $1 AND kind = $4 AND status = 'pending' AND amount_fen = $5 AND (order_id IS NULL OR order_id = $2)`,
      [refId, context.orderId, context.expiresAt, kind, context.amountFen],
    );
    if ((held.rowCount ?? 0) === 0) throw new ApiException(409, 'HOLD_FAILED');
  }

  /** Money is arriving: never refused for a known share. Whether it still buys anything is decided on `order.paid`. */
  async confirmLine(refId: string, orderId: string): Promise<void> {
    const found = await this.pool.query(`SELECT 1 FROM mod_court_booking.court_share WHERE id = $1 AND order_id = $2`, [refId, orderId]);
    if (found.rows.length === 0) throw new Error('court share is missing');
  }

  async releaseLine(refId: string, orderId: string | undefined): Promise<void> {
    if (!orderId) return;
    await this.pool.query(
      `UPDATE mod_court_booking.court_share SET status = 'lapsed', ended_at = now() WHERE id = $1 AND order_id = $2 AND status = 'pending'`,
      [refId, orderId],
    );
  }

  /** A joiner's or buyer's payment goes back only once this module has decided it is owed. */
  async refundPolicy(line: { refId: string | null; amountFen: number; refundedFen: number }): Promise<{ refundable: boolean; maxFen?: number }> {
    const share = line.refId ? await this.share(this.pool, line.refId) : null;
    const remaining = Math.max(0, line.amountFen - line.refundedFen);
    if (share?.status !== 'refund_due' || remaining <= 0) return { refundable: false, maxFen: 0 };
    return { refundable: true, maxFen: remaining };
  }

  private async onPaid(client: PoolClient, shareId: string, orderId: string): Promise<void> {
    const found = await this.share(client, shareId);
    if (!found || found.orderId !== orderId) return;
    const booking = (await this.load(client, found.bookingId, true)) as Booking;
    const share = (await this.share(client, shareId, true)) as Share;
    // 'lapsed' covers a payment confirmed just before its hold ran out; it is honoured if the place is still there.
    if (share.status !== 'pending' && share.status !== 'lapsed' && share.status !== 'withdrawn') return;
    if (share.status !== 'withdrawn' && (await this.acceptable(client, booking, share))) {
      if (share.kind === 'share') await this.activateShare(client, booking, share);
      else await this.completeTransfer(client, booking, share);
      return;
    }
    await this.asCourt(client, booking.tenantId, async () => {
      await client.query(
        `UPDATE mod_court_booking.court_share SET status = 'refund_due', paid_at = now(), ended_at = now() WHERE id = $1`,
        [share.id],
      );
      await this.publishEnded(client, booking, share, 'not_accepted', true);
      await publishMoneyDue(this.events, client, booking);
    });
  }

  private async acceptable(client: PoolClient, booking: Booking, share: Share): Promise<boolean> {
    if (!live(booking) || share.amountFen > (await this.availableFen(client, booking))) return false;
    const other = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mod_court_booking.court_share WHERE booking_id = $1 AND id <> $2 AND ${TAKEN}`,
      [booking.id, share.id],
    );
    if (share.kind === 'share') {
      if (booking.places === null || booking.shareFen !== share.amountFen || (other.rows[0]?.n ?? 0) >= booking.places) return false;
      return !(await this.holdsPlace(client, booking.id, share.userId, share.memberId, share.id));
    }
    if (booking.listPriceFen !== share.amountFen) return false;
    return this.assertMayOwn(booking, share.userId).then(
      () => true,
      (error: unknown) => {
        if (error instanceof ApiException) return false;
        throw error;
      },
    );
  }

  private async activateShare(client: PoolClient, booking: Booking, share: Share): Promise<void> {
    await this.asCourt(client, booking.tenantId, async () => {
      await client.query(
        `UPDATE mod_court_booking.court_share SET status = 'paid', payout = 'held', paid_at = now(), ended_at = NULL WHERE id = $1`,
        [share.id],
      );
      await this.events.publish(
        'court_share.joined',
        {
          bookingId: booking.id,
          tenantId: booking.tenantId,
          shareId: share.id,
          userId: share.userId,
          ownerUserId: booking.buyerUserId,
          amountFen: share.amountFen,
          occurredAt: new Date().toISOString(),
        },
        client,
      );
    });
    await this.returnNowIfDue(client, booking, share);
  }

  /** Ownership, check-in and no-show responsibility move together with the money owed to the seller. */
  private async completeTransfer(client: PoolClient, booking: Booking, share: Share): Promise<void> {
    const seller = booking.buyerUserId as string;
    await this.asCourt(client, booking.tenantId, async () => {
      await client.query(
        `UPDATE mod_court_booking.court_booking
         SET buyer_user_id = $2, payer_user_id = $3, transferred_at = now(), list_price_fen = NULL, share_places = NULL
         WHERE id = $1`,
        [booking.id, share.userId, seller],
      );
      // The seller's saved QR stops working at once.
      await client.query(`DELETE FROM mod_court_booking.check_in_token WHERE booking_id = $1`, [booking.id]);
      await client.query(
        `UPDATE mod_court_booking.court_share SET status = 'paid', payout = 'held', paid_at = now(), ended_at = NULL WHERE id = $1`,
        [share.id],
      );
      await this.events.publish(
        'court_transfer.completed',
        {
          bookingId: booking.id,
          tenantId: booking.tenantId,
          fromUserId: seller,
          toUserId: share.userId,
          priceFen: share.amountFen,
          occurredAt: new Date().toISOString(),
        },
        client,
      );
    });
    await this.returnNowIfDue(client, { ...booking, buyerUserId: share.userId, payerUserId: seller }, share);
  }

  // ---- money owed

  /** Send everything that is owed now on one booking. Never throws: what fails stays recorded and is tried again. */
  async settle(bookingId: string): Promise<void> {
    const rows = await this.pool.query<Share>(
      `SELECT ${SHARE} FROM mod_court_booking.court_share
       WHERE booking_id = $1 AND (status = 'refund_due' OR payout IN ('held', 'sending')) ORDER BY created_at, id`,
      [bookingId],
    );
    for (const share of rows.rows) {
      try {
        if (share.status === 'refund_due') await this.refundPayer(share);
        if (share.payout === 'held' || share.payout === 'sending') await this.returnToOwner(share);
      } catch (error) {
        this.logger.warn(`court share ${share.id} deferred: ${error instanceof ApiException ? error.code : 'error'}`);
      }
    }
  }

  /** Safe to run at any time, from any number of instances: returns fall due at the cancel cutoff. */
  async sweep(now = new Date()): Promise<void> {
    const rows = await this.pool.query<{ booking_id: string }>(
      `SELECT s.booking_id FROM mod_court_booking.court_share AS s
       JOIN mod_court_booking.court_booking AS b ON b.id = s.booking_id
       WHERE (s.status = 'refund_due' OR s.payout = 'sending'
          OR (s.payout = 'held' AND NOT b.refund_authorized AND b.waived_at IS NULL
              AND (b.status <> 'cancelled' OR b.forfeited_at IS NOT NULL)
              AND (s.kind = 'transfer' OR b.start_at - make_interval(hours => b.cancel_cutoff_hours::int) <= $1)))
         -- A refund the provider keeps refusing is retried by commerce, with its backoff.
         AND NOT EXISTS (SELECT 1 FROM core_commerce.refund AS f WHERE f.order_id IN (s.order_id, b.order_id)
           AND f.status = 'pending' AND f.created_by <> 'system' AND (f.attempt_count >= 2 OR f.accepted_at IS NOT NULL))
       GROUP BY s.booking_id ORDER BY min(s.created_at) LIMIT 200`,
      [now],
    );
    for (const row of rows.rows) await this.settle(row.booking_id);
  }

  private async returnNowIfDue(client: PoolClient, booking: Booking, share: Share): Promise<void> {
    if (!returnDue(booking, share.kind, new Date())) return;
    if (booking.payMethod === 'member_card') await this.creditCard(client, booking, share);
    else await this.asCourt(client, booking.tenantId, () => publishMoneyDue(this.events, client, booking));
  }

  private async creditCard(client: PoolClient, booking: Booking, share: Share): Promise<void> {
    await this.card().settle(
      client,
      { tenantId: booking.tenantId, userId: payerOf(booking), refType: 'court_booking', refId: booking.id },
      -share.amountFen,
    );
    await this.asCourt(client, booking.tenantId, () =>
      client.query(`UPDATE mod_court_booking.court_share SET payout = 'returned' WHERE id = $1`, [share.id]),
    );
  }

  /** The same amount goes back to whoever paid for the booking: card credit at once, an online payment after commit. */
  private async returnToOwner(found: Share): Promise<void> {
    const claim = await this.locked(found.bookingId, async (client, booking) => {
      const share = (await this.share(client, found.id, true)) as Share;
      if (share.payout === 'sending') return booking;
      if (share.payout !== 'held' || !returnDue(booking, share.kind, new Date())) return null;
      if (booking.payMethod === 'member_card') {
        await this.creditCard(client, booking, share);
        return null;
      }
      // Committed before the provider is called, so the refund policy and a later retry can see it.
      await this.asCourt(client, booking.tenantId, () =>
        client.query(`UPDATE mod_court_booking.court_share SET payout = 'sending' WHERE id = $1`, [share.id]),
      );
      return booking;
    });
    if (!claim?.orderId) return;
    const reason = found.kind === 'share' ? 'court_share_returned' : 'court_transfer_returned';
    const reasonText = found.kind === 'share' ? '拼场分摊退回' : '场地转让退款';
    const sent = await this.sendOwed({
      actorId: payerOf(claim),
      orderId: claim.orderId,
      key: `courtshare:${claim.id}:${found.id}`,
      amountFen: found.amountFen,
      line: { type: 'court_booking', refId: claim.id },
      reasonCode: reason,
      reasonText,
    });
    await this.pool.query(`UPDATE mod_court_booking.court_share SET payout = $2 WHERE id = $1 AND payout = 'sending'`, [
      found.id,
      sent ? 'returned' : 'void',
    ]);
  }

  /**
   * One owed amount back to an original payment, safe to repeat. When the booking's own refund or an admin got to the
   * line first, only what is left goes, under a second key. False: nothing was left at all.
   */
  private async sendOwed(owed: {
    actorId: string;
    orderId: string;
    key: string;
    amountFen: number;
    line: { type: string; refId: string };
    reasonCode: string;
    reasonText: string;
  }): Promise<boolean> {
    const restKey = `${owed.key}:rest`;
    const send = (amountFen: number, requestKey: string) =>
      this.commerce.refund(
        owed.actorId,
        owed.orderId,
        { amountFen, reasonCode: owed.reasonCode, reasonText: owed.reasonText },
        { requestKey, line: owed.line },
      );
    const started = async () =>
      (
        await this.pool.query<{ request_key: string; amount_fen: number }>(
          `SELECT request_key, amount_fen FROM core_commerce.refund WHERE request_key IN ($1, $2)`,
          [owed.key, restKey],
        )
      ).rows;
    const before = await started();
    const rest = before.find((row) => row.request_key === restKey);
    if (rest) {
      await send(rest.amount_fen, restKey);
      return true;
    }
    try {
      await send(owed.amountFen, owed.key);
      return true;
    } catch (error) {
      // A refund already reserved under this key is only ever retried: a second one beside it would pay twice.
      if (!nothingLeft(error) || (await started()).length > 0) throw error;
    }
    const left = await this.lineLeft(this.pool, owed.orderId, owed.line.type, owed.line.refId);
    if (left <= 0) return false;
    await send(Math.min(left, owed.amountFen), restKey);
    return true;
  }

  private async refundPayer(found: Share): Promise<void> {
    if (found.payMethod === 'member_card') {
      await this.locked(found.bookingId, async (client, booking) => {
        const share = (await this.share(client, found.id, true)) as Share;
        if (share.status !== 'refund_due') return;
        await this.card().refundAll(client, { tenantId: share.tenantId, userId: share.userId, refType: 'court_booking', refId: share.id });
        await this.setStatus(client, booking, share, 'refunded');
      });
      return;
    }
    if (!found.orderId) return;
    await this.sendOwed({
      actorId: found.userId,
      orderId: found.orderId,
      key: `courtshare-back:${found.id}`,
      amountFen: found.amountFen,
      line: { type: found.kind === 'share' ? SHARE_LINE_TYPE : TRANSFER_LINE_TYPE, refId: found.id },
      reasonCode: 'court_share_refunded',
      reasonText: '拼场或转让款项退回',
    });
    await this.pool.query(`UPDATE mod_court_booking.court_share SET status = 'refunded' WHERE id = $1 AND status = 'refund_due'`, [found.id]);
  }

  // ---- shared checks and reads

  private locked<T>(bookingId: string, work: (client: PoolClient, booking: Booking) => Promise<T>): Promise<T> {
    return withTransaction(this.pool, async (client) => {
      const booking = await this.load(client, bookingId, true);
      if (!booking) throw new ApiException(404, 'NOT_FOUND');
      return work(client, booking);
    });
  }

  private asCourt<T>(client: PoolClient, tenantId: string, fn: () => Promise<T>): Promise<T> {
    return withRlsRole(client, ROLE, tenantId, fn);
  }

  private async load(db: Pool | PoolClient, id: string, lock = false): Promise<Booking | null> {
    const rows = await db.query<Booking>(
      `SELECT ${BOOKING} FROM mod_court_booking.court_booking AS b WHERE b.id = $1${lock ? ' FOR UPDATE' : ''}`,
      [id],
    );
    return rows.rows[0] ?? null;
  }

  private async share(db: Pool | PoolClient, id: string, lock = false): Promise<Share | null> {
    const rows = await db.query<Share>(`SELECT ${SHARE} FROM mod_court_booking.court_share WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
    return rows.rows[0] ?? null;
  }

  private async assertOwnerEligible(client: PoolClient, booking: Booking, userId: string): Promise<void> {
    if (booking.buyerUserId !== userId) throw new ApiException(404, 'NOT_FOUND');
    await this.tenancy.assertOperational(booking.tenantId);
    let paid = booking.channel === 'app' && booking.payerUserId === null && live(booking);
    if (paid && booking.payMethod === 'online') {
      const captured = await client.query(`SELECT 1 FROM core_commerce.payment_ledger WHERE order_id = $1 AND entry_type = 'capture'`, [
        booking.orderId,
      ]);
      paid = captured.rows.length > 0;
    } else if (booking.payMethod !== 'member_card') {
      paid = false;
    }
    if (!paid) throw new ApiException(409, 'SHARE_NOT_ELIGIBLE');
  }

  private async assertAdult(userId: string): Promise<void> {
    const rows = await this.pool.query<{ dob: string }>(
      `SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS dob FROM core_profiles.members WHERE account_id = $1`,
      [userId],
    );
    if (rows.rows.some((row) => ageYears(row.dob) < ADULT_AGE)) throw new ApiException(403, 'MINOR_CANNOT_ORDER');
  }

  private async assertOwnMember(userId: string, memberId: string): Promise<void> {
    const rows = await this.pool.query(
      `SELECT 1 FROM core_profiles.members AS m JOIN core_profiles.households AS h ON h.id = m.household_id
       WHERE m.id = $1 AND m.status <> 'archived' AND (h.primary_guardian_account_id = $2 OR m.account_id = $2)`,
      [memberId, userId],
    );
    if (rows.rows.length === 0) throw new ApiException(404, 'MEMBER_NOT_FOUND');
  }

  /** A buyer takes the booking on the venue's ordinary terms: limits and suspension included. */
  private async assertMayOwn(booking: Booking, userId: string): Promise<void> {
    await this.rules.assertAppBooking({
      tenantId: booking.tenantId,
      locationId: booking.locationId,
      userId,
      startAt: booking.startAt,
      excludeId: booking.id,
    });
  }

  private acknowledge(booking: Booking, acknowledged: boolean | undefined): void {
    if (!acknowledged && !isFreeToCancel(new Date(), booking.startAt, booking.cancelCutoffHours)) {
      throw new ApiException(409, 'ACKNOWLEDGE_REQUIRED');
    }
  }

  private async replayed(client: PoolClient, userId: string, key: string, hash: string): Promise<string | null> {
    const rows = await client.query<{ id: string; request_hash: string }>(
      `SELECT id, request_hash FROM mod_court_booking.court_share WHERE user_id = $1 AND idempotency_key = $2`,
      [userId, key],
    );
    const found = rows.rows[0];
    if (found && found.request_hash !== hash) throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
    return found?.id ?? null;
  }

  private async taken(client: PoolClient, bookingId: string): Promise<number> {
    const rows = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mod_court_booking.court_share WHERE booking_id = $1 AND ${TAKEN}`,
      [bookingId],
    );
    return rows.rows[0]?.n ?? 0;
  }

  private async holdsPlace(client: PoolClient, bookingId: string, userId: string, memberId: string | null, except?: string): Promise<boolean> {
    const rows = await client.query(
      `SELECT 1 FROM mod_court_booking.court_share
       WHERE booking_id = $1 AND user_id = $2 AND member_id IS NOT DISTINCT FROM $3 AND id IS DISTINCT FROM $4::uuid
         AND status IN ('pending', 'paid', 'left')`,
      [bookingId, userId, memberId, except ?? null],
    );
    return rows.rows.length > 0;
  }

  private async lapseExpired(client: PoolClient, booking: Booking): Promise<void> {
    await this.asCourt(client, booking.tenantId, () =>
      client.query(
        `UPDATE mod_court_booking.court_share SET status = 'lapsed', ended_at = now()
         WHERE booking_id = $1 AND status = 'pending' AND expires_at <= now()`,
        [booking.id],
      ),
    );
  }

  private async lineLeft(db: Pool | PoolClient, orderId: string, lineType: string, refId: string): Promise<number> {
    const rows = await db.query<{ fen: number }>(
      `SELECT coalesce(sum(amount_fen - refunded_fen), 0)::int AS fen FROM core_commerce.order_line
       WHERE order_id = $1 AND line_type = $2 AND ref_id = $3`,
      [orderId, lineType, refId],
    );
    return rows.rows[0]?.fen ?? 0;
  }

  /** What the person who paid for the booking has still paid for it. */
  private async paidFen(client: PoolClient, booking: Booking): Promise<number> {
    if (booking.payMethod === 'online') return this.lineLeft(client, booking.orderId as string, 'court_booking', booking.id);
    const returned = await client.query<{ fen: number }>(
      `SELECT coalesce(sum(amount_fen), 0)::int AS fen FROM mod_court_booking.court_share WHERE booking_id = $1 AND payout = 'returned'`,
      [booking.id],
    );
    return booking.totalFen - (returned.rows[0]?.fen ?? 0);
  }

  /** `paidFen` less what is already promised back, so returns can never exceed the payment. */
  private async availableFen(client: PoolClient, booking: Booking): Promise<number> {
    const promised = await client.query<{ fen: number }>(
      `SELECT coalesce(sum(s.amount_fen), 0)::int AS fen FROM mod_court_booking.court_share AS s
       WHERE s.booking_id = $1 AND s.payout IN ('held', 'sending')
         AND NOT EXISTS (SELECT 1 FROM core_commerce.refund AS r WHERE r.request_key = 'courtshare:' || s.booking_id || ':' || s.id)`,
      [booking.id],
    );
    return (await this.paidFen(client, booking)) - (promised.rows[0]?.fen ?? 0);
  }

  private async insert(
    client: PoolClient,
    booking: Booking,
    input: { kind: 'share' | 'transfer'; userId: string; memberId: string | null; amountFen: number; payMethod: Method; key: string; hash: string },
  ): Promise<Share> {
    const id = randomUUID();
    const expiresAt = new Date(Date.now() + HOLD_TTL_SECONDS * 1000);
    await this.asCourt(client, booking.tenantId, () =>
      client.query(
        `INSERT INTO mod_court_booking.court_share
          (id, tenant_id, booking_id, kind, user_id, member_id, amount_fen, pay_method, status, idempotency_key, request_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9, $10, $11)`,
        [
          id,
          booking.tenantId,
          booking.id,
          input.kind,
          input.userId,
          input.memberId,
          input.amountFen,
          input.payMethod,
          input.key,
          input.hash,
          expiresAt,
        ],
      ),
    );
    return (await this.share(client, id)) as Share;
  }

  private card(): StoredValueProvider {
    const card = this.extensions.storedValue();
    if (!card) throw new ApiException(409, 'MODULE_NOT_ENABLED');
    return card;
  }

  private async charge(client: PoolClient, share: Share): Promise<void> {
    await this.card().charge(
      client,
      { tenantId: share.tenantId, userId: share.userId, refType: 'court_booking', refId: share.id },
      share.amountFen,
    );
  }

  private async setStatus(client: PoolClient, booking: Booking, share: Share, status: 'withdrawn' | 'refunded'): Promise<void> {
    await this.asCourt(client, booking.tenantId, () =>
      client.query(`UPDATE mod_court_booking.court_share SET status = $2, ended_at = now() WHERE id = $1`, [share.id, status]),
    );
  }

  private async publishEnded(
    client: PoolClient,
    booking: Booking,
    share: Share,
    reason: 'left' | 'not_accepted',
    refunded: boolean,
  ): Promise<void> {
    await this.events.publish(
      'court_share.ended',
      {
        bookingId: booking.id,
        tenantId: booking.tenantId,
        shareId: share.id,
        userId: share.userId,
        ownerUserId: booking.buyerUserId,
        amountFen: share.amountFen,
        reason,
        refunded,
        occurredAt: new Date().toISOString(),
      },
      client,
    );
  }

  private async present(userId: string, shareId: string): Promise<Record<string, unknown>> {
    const share = await this.share(this.pool, shareId);
    if (!share || share.userId !== userId) throw new ApiException(404, 'NOT_FOUND');
    const booking = (await this.load(this.pool, share.bookingId)) as Booking;
    const payable = share.status === 'pending' && share.payMethod === 'online' && share.expiresAt.getTime() > Date.now();
    return {
      id: share.id,
      kind: share.kind,
      status: share.status,
      amountFen: share.amountFen,
      payMethod: share.payMethod,
      memberId: share.memberId,
      orderId: share.orderId,
      expiresAt: share.status === 'pending' ? share.expiresAt.toISOString() : null,
      /** The order line to create, while the place is held and unpaid. */
      orderLine: payable && !share.orderId ? { type: share.kind === 'share' ? SHARE_LINE_TYPE : TRANSFER_LINE_TYPE, refId: share.id } : null,
      booking: { ...summary(booking), status: booking.status },
    };
  }
}

function summary(booking: Booking): Record<string, unknown> {
  return {
    bookingId: booking.id,
    locationId: booking.locationId,
    locationName: booking.locationName,
    resourceName: booking.resourceName,
    startAt: booking.startAt.toISOString(),
    endAt: booking.endAt.toISOString(),
    freeCancelUntil: freeCancelUntil(booking.startAt, booking.cancelCutoffHours).toISOString(),
  };
}

/** Still a booking somebody can join or buy. */
function live(booking: Booking): boolean {
  return booking.status === 'confirmed' && !booking.refundAuthorized && !booking.waivedAt && booking.startAt.getTime() > Date.now();
}

/**
 * A share is owed to the organiser once it can no longer be taken back, which is the cancel cutoff; a transfer price at
 * once. A forfeited booking still owes it, a refunded or waived one does not (its own refund covers everything).
 */
function returnDue(booking: Booking, kind: 'share' | 'transfer', now: Date): boolean {
  if (booking.refundAuthorized || booking.waivedAt || (booking.status === 'cancelled' && !booking.forfeitedAt)) return false;
  return kind === 'transfer' || now.getTime() >= freeCancelUntil(booking.startAt, booking.cancelCutoffHours).getTime();
}

/**
 * Still within the joiner's time, and nothing sent to the organiser yet. The second test holds even when another
 * instance's clock saw the cutoff pass first: money cannot go both ways.
 */
function mayTakeBack(booking: Booking, share: Share): boolean {
  return share.payout === 'held' && isFreeToCancel(new Date(), booking.startAt, booking.cancelCutoffHours);
}

function payerOf(booking: Booking): string {
  return (booking.payerUserId ?? booking.buyerUserId) as string;
}

function nothingLeft(error: unknown): boolean {
  return error instanceof ApiException && (error.code === 'REFUND_AMOUNT_EXCEEDS_REMAINING' || error.code === 'ORDER_NOT_REFUNDABLE');
}

function idempotencyKey(raw: string): string {
  const key = raw.trim();
  if (key.length < 8 || key.length > 200) throw new ApiException(400, 'IDEMPOTENCY_KEY_REQUIRED');
  return key;
}

function digest(parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
