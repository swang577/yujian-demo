import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { CommerceService } from '../../core/commerce/commerce.service';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { hmacSha256Hex } from '../../core/kernel/security/hash';
import { assertMainlandPhone } from '../../core/identity/phone';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { DISPLAY_TIMEZONE, isRealDate } from '../scheduling/scheduling.policy';
import { LOOKUP_PER_HOUR, offlinePaymentNeedsApproval } from './front-desk.policy';
import { withFrontDeskTransaction } from './front-desk.tx';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface CustomerRef {
  buyerUserId: string | null;
  guestId: string | null;
}

interface BookingRef {
  type?: string;
  id?: string;
}

@Injectable()
export class FrontDeskService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(CommerceService) private readonly commerce: CommerceService,
  ) {}

  onModuleInit(): void {
    this.extensions.registerPhoneVerified({
      onPhoneVerified: (userId, phoneHash) => this.offerGuestLinks(userId, phoneHash),
    });
  }

  async lookup(actor: TenantContext, phoneInput: string | undefined): Promise<{ userId: string }> {
    await this.tenancy.assertOperational(actor.tenantId);
    await this.limits.hit(`front-desk:lookup:${actor.membershipId}`, LOOKUP_PER_HOUR, 60 * 60 * 1000, 'RATE_LIMITED');
    const phone = assertMainlandPhone(phoneInput ?? '');
    const phoneHash = hmacSha256Hex(this.env.PHONE_HASH_SECRET, phone);
    const rows = await this.pool.query<{ id: string }>(
      `SELECT id FROM core_identity.users WHERE phone_hash = $1 AND anonymized_at IS NULL`,
      [phoneHash],
    );
    const userId = rows.rows[0]?.id;
    if (!userId) throw new ApiException(404, 'CUSTOMER_NOT_FOUND');
    return { userId };
  }

  async createGuest(actor: TenantContext, input: { displayName: string; phone: string }): Promise<{ id: string; displayName: string; phoneLast4: string; created: boolean }> {
    await this.tenancy.assertOperational(actor.tenantId);
    const phone = assertMainlandPhone(input.phone);
    const phoneHash = hmacSha256Hex(this.env.PHONE_HASH_SECRET, phone);
    const phoneLast4 = phone.slice(-4);
    const displayName = input.displayName.trim();
    const existing = await this.pool.query<{ id: string; display_name: string }>(
      `SELECT id, display_name FROM mod_front_desk.guest_customer WHERE tenant_id = $1 AND phone_hash = $2`,
      [actor.tenantId, phoneHash],
    );
    if (existing.rows[0]) {
      return { id: existing.rows[0].id, displayName: existing.rows[0].display_name, phoneLast4, created: false };
    }
    const id = randomUUID();
    await withFrontDeskTransaction(this.pool, actor.tenantId, async (client) => {
      await client.query(
        `INSERT INTO mod_front_desk.guest_customer (id, tenant_id, display_name, phone_hash, phone_last4)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, actor.tenantId, displayName, phoneHash, phoneLast4],
      );
      await this.audit.append({
        actorType: 'staff',
        actorId: actor.membershipId,
        action: 'frontdesk.guest_created',
        targetType: 'guest_customer',
        targetId: id,
        metadata: { guestId: id, phoneLast4, tenantId: actor.tenantId },
        client,
      });
    });
    return { id, displayName, phoneLast4, created: true };
  }

  async bookCourt(
    actor: TenantContext,
    idempotencyKey: string,
    input: { locationId: string; slotIds: string[]; userId?: string; guestId?: string },
  ): Promise<{ orderId: string; payableFen: number; status: string; holdId: string; replayed: boolean }> {
    await this.tenancy.assertOperational(actor.tenantId);
    const customer = await this.resolveCustomer(actor, input);
    await this.assertLocation(actor.tenantId, input.locationId);
    const provider = this.extensions.deskHold('court_booking');
    if (!provider) throw new ApiException(409, 'MODULE_NOT_ENABLED');
    const held = await provider.createHold({ buyerUserId: customer.buyerUserId, locationId: input.locationId, slotIds: input.slotIds });
    return this.openOrder(actor, idempotencyKey, customer, 'court_booking', held.holdId, input.slotIds);
  }

  async bookLesson(
    actor: TenantContext,
    idempotencyKey: string,
    input: { coachProfileId: string; lessonType: string; slotIds: string[]; memberId?: string; userId?: string; guestId?: string },
  ): Promise<{ orderId: string; payableFen: number; status: string; holdId: string; replayed: boolean }> {
    await this.tenancy.assertOperational(actor.tenantId);
    const customer = await this.resolveCustomer(actor, input);
    await this.assertCoach(actor.tenantId, input.coachProfileId);
    const provider = this.extensions.deskHold('lesson');
    if (!provider) throw new ApiException(409, 'MODULE_NOT_ENABLED');
    const held = await provider.createHold({
      buyerUserId: customer.buyerUserId,
      coachProfileId: input.coachProfileId,
      lessonType: input.lessonType,
      slotIds: input.slotIds,
      memberId: input.memberId,
    });
    return this.openOrder(actor, idempotencyKey, customer, 'lesson', held.holdId, input.slotIds);
  }

  /** Household members of a customer found by phone, so the desk can sell to the right one. */
  async customerMembers(actor: TenantContext, userId: string): Promise<{ members: Record<string, unknown>[] }> {
    await this.tenancy.assertOperational(actor.tenantId);
    if (!UUID_RE.test(userId)) throw new ApiException(400, 'VALIDATION_FAILED');
    await this.limits.hit(`front-desk:members:${actor.membershipId}`, LOOKUP_PER_HOUR, 60 * 60 * 1000, 'RATE_LIMITED');
    const rows = await this.pool.query<{ id: string; display_name: string; who: string; status: string }>(
      `SELECT m.id, m.display_name, m.who::text AS who, m.status::text AS status
       FROM core_profiles.members AS m JOIN core_profiles.households AS h ON h.id = m.household_id
       WHERE (h.primary_guardian_account_id = $1 OR m.account_id = $1) AND m.status <> 'archived'
       ORDER BY m.created_at, m.id`,
      [userId],
    );
    await this.audit.append({
      actorType: 'staff',
      actorId: actor.userId,
      action: 'frontdesk.members_viewed',
      targetType: 'user',
      targetId: userId,
      metadata: { tenantId: actor.tenantId, count: rows.rows.length },
    });
    return { members: rows.rows.map((row) => ({ memberId: row.id, name: row.display_name, who: row.who, status: row.status })) };
  }

  /** Opens the order for a package sold at the counter; the offline payment route then pays and credits it. */
  async sellPackage(
    actor: TenantContext,
    idempotencyKey: string,
    input: { memberId: string; productId: string },
  ): Promise<{ orderId: string; payableFen: number; status: string; replayed: boolean }> {
    await this.tenancy.assertOperational(actor.tenantId);
    const provider = this.extensions.deskSale();
    if (!provider) throw new ApiException(409, 'MODULE_NOT_ENABLED');
    const sale = await provider.prepare({ tenantId: actor.tenantId, productId: input.productId, memberId: input.memberId });
    const opened = await this.openOrder(actor, idempotencyKey, { buyerUserId: sale.buyerUserId, guestId: null }, provider.lineType, sale.refId, []);
    return { orderId: opened.orderId, payableFen: opened.payableFen, status: opened.status, replayed: opened.replayed };
  }

  async approveOfflinePayment(actor: TenantContext, input: { orderId: string; amountFen: number }): Promise<{ approvalId: string }> {
    await this.tenancy.assertOperational(actor.tenantId);
    if (actor.role !== 'manager' && actor.role !== 'owner') throw new ApiException(403, 'FORBIDDEN');
    await this.requireDeskOrder(actor.tenantId, input.orderId);
    const approvalId = randomUUID();
    await withFrontDeskTransaction(this.pool, actor.tenantId, async (client) => {
      await client.query(
        `INSERT INTO mod_front_desk.offline_payment_approval
          (id, tenant_id, order_id, amount_fen, created_by_membership_id, created_by_role)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [approvalId, actor.tenantId, input.orderId, input.amountFen, actor.membershipId, actor.role],
      );
    });
    return { approvalId };
  }

  async recordOfflinePayment(
    actor: TenantContext,
    orderId: string,
    input: { channel: 'cash' | 'venue_pos' | 'external_wechat'; amountFen: number; note?: string },
    approvalId?: string,
  ): Promise<{ orderId: string; status: string; paymentMethod: 'offline'; channel: string; amountFen: number }> {
    await this.tenancy.assertOperational(actor.tenantId);
    if (!UUID_RE.test(orderId)) throw new ApiException(404, 'NOT_FOUND');
    await this.requireDeskOrder(actor.tenantId, orderId);
    const needsApproval = offlinePaymentNeedsApproval(actor.role, input.amountFen);
    if (needsApproval && (!approvalId || !UUID_RE.test(approvalId))) throw new ApiException(403, 'APPROVAL_REQUIRED');
    const occurredAt = new Date().toISOString();
    const order = await this.commerce.recordOfflinePayment({
      orderId,
      amountFen: input.amountFen,
      channel: input.channel,
      recordedByMembershipId: actor.membershipId,
      note: input.note,
      beforeConfirm: needsApproval
        ? async (client) => {
            await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [actor.tenantId]);
            const used = await client.query(
              `UPDATE mod_front_desk.offline_payment_approval
               SET used_at = now()
               WHERE id = $1 AND tenant_id = $2 AND order_id = $3 AND amount_fen = $4
                 AND used_at IS NULL AND created_by_role IN ('manager', 'owner')
               RETURNING id`,
              [approvalId, actor.tenantId, orderId, input.amountFen],
            );
            if ((used.rowCount ?? 0) === 0) throw new ApiException(403, 'APPROVAL_REQUIRED');
          }
        : undefined,
      events: [
        {
          name: 'frontdesk.offline_payment_recorded',
          payload: {
            tenantId: actor.tenantId,
            orderId,
            channel: input.channel,
            amountFen: input.amountFen,
            membershipId: actor.membershipId,
            occurredAt,
          },
        },
      ],
    });
    return { orderId: order.id, status: order.status, paymentMethod: 'offline', channel: input.channel, amountFen: input.amountFen };
  }

  async daySheet(actor: TenantContext, date: string | undefined): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    if (!date || !isRealDate(date)) throw new ApiException(400, 'VALIDATION_FAILED');
    const slots = await this.pool.query<{
      id: string;
      start_at: Date;
      end_at: Date;
      resource_name: string;
      booking_ref: BookingRef | null;
    }>(
      `SELECT s.id, s.start_at, s.end_at, r.name AS resource_name, s.booking_ref
       FROM mod_scheduling.slot AS s
       JOIN mod_scheduling.resource AS r ON r.id = s.resource_id
       WHERE s.tenant_id = $1 AND s.status = 'booked'
         AND (s.start_at AT TIME ZONE 'Asia/Shanghai')::date = $2::date
       ORDER BY s.start_at, s.id`,
      [actor.tenantId, date],
    );
    const courtIds = slots.rows.filter((row) => row.booking_ref?.type === 'court_booking' && row.booking_ref.id).map((row) => row.booking_ref?.id ?? '');
    const lessonIds = slots.rows.filter((row) => row.booking_ref?.type === 'lesson_booking' && row.booking_ref.id).map((row) => row.booking_ref?.id ?? '');
    const courts = await this.bookingLabels('mod_court_booking.court_booking', courtIds);
    const lessons = await this.bookingLabels('mod_coaching.lesson_booking', lessonIds);
    const rows: Record<string, unknown>[] = slots.rows.map((slot) => {
      const ref = slot.booking_ref;
      const detail = ref?.type === 'court_booking' ? courts.get(ref.id ?? '') : ref?.type === 'lesson_booking' ? lessons.get(ref.id ?? '') : undefined;
      return {
        kind: 'slot',
        id: slot.id,
        bookingType: ref?.type ?? null,
        bookingId: ref?.id ?? null,
        customerLabel: detail?.customerLabel ?? '访客',
        resource: slot.resource_name,
        startAt: slot.start_at.toISOString(),
        endAt: slot.end_at.toISOString(),
        checkInStatus: detail?.checkInStatus ?? 'booked',
        source: detail?.source ?? 'platform',
      };
    });
    if (await this.relationExists('mod_classes.class_session')) {
      const sessions = await this.pool.query<{
        id: string;
        class_name: string;
        resource_name: string;
        starts_at: Date;
        ends_at: Date;
        enrolled: number;
        checked_in: number;
      }>(
        `SELECT s.id, t.name AS class_name, COALESCE(loc.name, t.name) AS resource_name, s.starts_at, s.ends_at,
                (SELECT count(*)::int FROM mod_classes.enrollment AS e WHERE e.session_id = s.id AND e.status = 'enrolled') AS enrolled,
                (SELECT count(*)::int FROM mod_classes.attendance AS a
                  JOIN mod_classes.enrollment AS e ON e.session_id = a.session_id AND e.member_id = a.member_id
                  WHERE a.session_id = s.id AND e.status = 'enrolled') AS checked_in
         FROM mod_classes.class_session AS s
         JOIN mod_classes.class_template AS t ON t.id = s.template_id
         LEFT JOIN core_tenancy.location AS loc ON loc.id = t.location_id
         WHERE s.tenant_id = $1 AND s.status = 'scheduled'
           AND (s.starts_at AT TIME ZONE 'Asia/Shanghai')::date = $2::date
         ORDER BY s.starts_at, s.id`,
        [actor.tenantId, date],
      );
      for (const session of sessions.rows) {
        rows.push({
          kind: 'class_session',
          id: session.id,
          bookingType: null,
          bookingId: null,
          customerLabel: session.class_name,
          resource: session.resource_name,
          startAt: session.starts_at.toISOString(),
          endAt: session.ends_at.toISOString(),
          checkInStatus: session.enrolled > 0 && session.checked_in >= session.enrolled ? 'checked_in' : 'booked',
          source: 'platform',
        });
      }
    }
    rows.sort((left, right) => String(left.startAt).localeCompare(String(right.startAt)) || String(left.id).localeCompare(String(right.id)));
    return { date, timezone: DISPLAY_TIMEZONE, rows };
  }

  async checkIn(actor: TenantContext, input: { targetType: 'court_booking' | 'lesson_booking' | 'class_session'; targetId: string; memberId?: string }): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    if (input.targetType === 'class_session' && !input.memberId) throw new ApiException(400, 'VALIDATION_FAILED');
    const provider = this.extensions.deskCheckIn(input.targetType);
    if (!provider) throw new ApiException(409, 'MODULE_NOT_ENABLED');
    return provider.checkIn(actor, input.targetId, input.memberId);
  }

  async listMyOffers(userId: string): Promise<{ offers: Record<string, unknown>[] }> {
    const user = await this.pool.query<{ phone_hash: string | null }>(
      `SELECT phone_hash FROM core_identity.users WHERE id = $1 AND anonymized_at IS NULL AND phone_verified_at IS NOT NULL`,
      [userId],
    );
    const phoneHash = user.rows[0]?.phone_hash?.trim();
    if (phoneHash) await this.offerGuestLinks(userId, phoneHash);
    const rows = await this.pool.query<{ id: string; guest_customer_id: string; tenant_id: string; display_name: string; phone_last4: string; offered_at: Date }>(
      `SELECT o.id, o.guest_customer_id, g.tenant_id, g.display_name, g.phone_last4, o.offered_at
       FROM mod_front_desk.guest_link_offer AS o
       JOIN mod_front_desk.guest_customer AS g ON g.id = o.guest_customer_id
       WHERE o.user_id = $1 AND o.status = 'pending'
       ORDER BY o.offered_at, o.id`,
      [userId],
    );
    return {
      offers: rows.rows.map((row) => ({
        id: row.id,
        guestCustomerId: row.guest_customer_id,
        tenantId: row.tenant_id,
        displayName: row.display_name,
        phoneLast4: row.phone_last4.trim(),
        offeredAt: row.offered_at.toISOString(),
        status: 'pending',
      })),
    };
  }

  async acceptOffer(userId: string, offerId: string): Promise<{ guestCustomerId: string; linkedUserId: string }> {
    if (!UUID_RE.test(offerId)) throw new ApiException(404, 'NOT_FOUND');
    const client = await this.pool.connect();
    let committed = false;
    try {
      await client.query('BEGIN');
      const locked = await client.query<{ id: string; guest_customer_id: string; status: string; tenant_id: string }>(
        `SELECT o.id, o.guest_customer_id, o.status, g.tenant_id
         FROM mod_front_desk.guest_link_offer AS o
         JOIN mod_front_desk.guest_customer AS g ON g.id = o.guest_customer_id
         WHERE o.id = $1 AND o.user_id = $2
         FOR UPDATE OF o`,
        [offerId, userId],
      );
      const offer = locked.rows[0];
      if (!offer) throw new ApiException(404, 'NOT_FOUND');
      if (offer.status !== 'pending') throw new ApiException(409, 'CONFLICT');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [offer.tenant_id]);
      await client.query(
        `UPDATE mod_front_desk.guest_customer
         SET linked_user_id = $2, link_confirmed_at = now(), updated_at = now()
         WHERE id = $1 AND linked_user_id IS NULL`,
        [offer.guest_customer_id, userId],
      );
      await client.query(
        `UPDATE mod_front_desk.guest_link_offer SET status = 'accepted', responded_at = now() WHERE id = $1`,
        [offer.id],
      );
      await client.query(
        `UPDATE mod_front_desk.front_desk_order_link SET buyer_user_id = $2
         WHERE guest_customer_id = $1 AND buyer_user_id IS NULL`,
        [offer.guest_customer_id, userId],
      );
      await client.query(
        `UPDATE core_commerce."order" AS buyer_order
         SET buyer_user_id = $2, updated_at = now()
         FROM mod_front_desk.front_desk_order_link AS link
         WHERE link.order_id = buyer_order.id AND link.guest_customer_id = $1 AND buyer_order.buyer_user_id IS NULL`,
        [offer.guest_customer_id, userId],
      );
      if (await this.relationExists('mod_court_booking.court_booking', client)) {
        await client.query(
          `UPDATE mod_court_booking.court_booking AS booking
           SET buyer_user_id = $2
           FROM mod_front_desk.front_desk_order_link AS link
           WHERE link.order_id = booking.order_id AND link.guest_customer_id = $1 AND booking.buyer_user_id IS NULL`,
          [offer.guest_customer_id, userId],
        );
      }
      if (await this.relationExists('mod_coaching.lesson_booking', client)) {
        await client.query(
          `UPDATE mod_coaching.lesson_booking AS booking
           SET buyer_user_id = $2
           FROM mod_front_desk.front_desk_order_link AS link
           WHERE link.order_id = booking.order_id AND link.guest_customer_id = $1 AND booking.buyer_user_id IS NULL`,
          [offer.guest_customer_id, userId],
        );
        await client.query(
          `UPDATE mod_coaching.lesson_hold AS hold
           SET buyer_user_id = $2
           FROM mod_front_desk.front_desk_order_link AS link
           WHERE link.order_id = hold.order_id AND link.guest_customer_id = $1 AND hold.buyer_user_id IS NULL`,
          [offer.guest_customer_id, userId],
        );
      }
      await client.query('COMMIT');
      committed = true;
      return { guestCustomerId: offer.guest_customer_id, linkedUserId: userId };
    } catch (error) {
      if (!committed) await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async declineOffer(userId: string, offerId: string): Promise<{ offerId: string; status: 'declined' }> {
    if (!UUID_RE.test(offerId)) throw new ApiException(404, 'NOT_FOUND');
    const existing = await this.pool.query<{ status: string; tenant_id: string }>(
      `SELECT o.status, g.tenant_id
       FROM mod_front_desk.guest_link_offer AS o
       JOIN mod_front_desk.guest_customer AS g ON g.id = o.guest_customer_id
       WHERE o.id = $1 AND o.user_id = $2`,
      [offerId, userId],
    );
    const row = existing.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    if (row.status === 'declined') return { offerId, status: 'declined' };
    if (row.status !== 'pending') throw new ApiException(409, 'CONFLICT');
    await withFrontDeskTransaction(this.pool, row.tenant_id, async (client) => {
      await client.query(
        `UPDATE mod_front_desk.guest_link_offer
         SET status = 'declined', responded_at = now()
         WHERE id = $1 AND user_id = $2 AND status = 'pending'`,
        [offerId, userId],
      );
    });
    return { offerId, status: 'declined' };
  }

  private async offerGuestLinks(userId: string, phoneHash: string): Promise<void> {
    const hash = phoneHash.trim();
    if (!hash) return;
    await this.pool.query(
      `INSERT INTO mod_front_desk.guest_link_offer (id, guest_customer_id, user_id, status, offered_at)
       SELECT gen_random_uuid(), guest.id, $1, 'pending', now()
       FROM mod_front_desk.guest_customer AS guest
       WHERE guest.phone_hash = $2
         AND guest.linked_user_id IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM mod_front_desk.guest_link_offer AS offer
           WHERE offer.guest_customer_id = guest.id
             AND offer.status IN ('pending', 'accepted', 'declined')
         )`,
      [userId, hash],
    );
  }

  private async openOrder(
    actor: TenantContext,
    idempotencyKey: string,
    customer: CustomerRef,
    lineType: 'court_booking' | 'lesson' | 'package_purchase',
    holdId: string,
    slotIds: string[],
  ): Promise<{ orderId: string; payableFen: number; status: string; holdId: string; replayed: boolean }> {
    const metadata: Record<string, unknown> = {
      source: 'front_desk',
      created_by_membership_id: actor.membershipId,
    };
    if (customer.guestId) metadata.guest_customer_id = customer.guestId;
    const occurredAt = new Date().toISOString();
    const created = await this.commerce.createAttributedOrder({
      buyerUserId: customer.buyerUserId,
      idempotencyScope: `desk:${actor.membershipId}:${customer.guestId ?? customer.buyerUserId ?? 'none'}`,
      idempotencyKey,
      body: { lines: [{ type: lineType, refId: holdId, quantity: 1 }] },
      metadata,
      withinTransaction: async (client, orderId) => {
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [actor.tenantId]);
        await client.query(
          `INSERT INTO mod_front_desk.front_desk_order_link
            (id, tenant_id, order_id, guest_customer_id, buyer_user_id, source, created_by_membership_id, booking_refs)
           VALUES ($1, $2, $3, $4, $5, 'front_desk', $6, $7::jsonb)`,
          [
            randomUUID(),
            actor.tenantId,
            orderId,
            customer.guestId,
            customer.buyerUserId,
            actor.membershipId,
            JSON.stringify([{ type: lineType, holdId, slotIds }]),
          ],
        );
        if (slotIds.length === 0) return;
        await this.events.publish(
          'frontdesk.booking_created',
          { tenantId: actor.tenantId, orderId, source: 'front_desk', membershipId: actor.membershipId, slotIds, occurredAt },
          client,
        );
      },
    });
    return {
      orderId: created.order.id,
      payableFen: created.order.payableFen,
      status: created.order.status,
      holdId,
      replayed: created.replayed,
    };
  }

  private async resolveCustomer(actor: TenantContext, input: { userId?: string; guestId?: string }): Promise<CustomerRef> {
    if (Boolean(input.userId) === Boolean(input.guestId)) throw new ApiException(400, 'VALIDATION_FAILED');
    if (input.userId) {
      const user = await this.pool.query(`SELECT 1 FROM core_identity.users WHERE id = $1 AND anonymized_at IS NULL`, [input.userId]);
      if ((user.rowCount ?? 0) === 0) throw new ApiException(404, 'CUSTOMER_NOT_FOUND');
      return { buyerUserId: input.userId, guestId: null };
    }
    const guest = await this.pool.query(`SELECT 1 FROM mod_front_desk.guest_customer WHERE id = $1 AND tenant_id = $2`, [
      input.guestId,
      actor.tenantId,
    ]);
    if ((guest.rowCount ?? 0) === 0) throw new ApiException(404, 'CUSTOMER_NOT_FOUND');
    return { buyerUserId: null, guestId: input.guestId ?? null };
  }

  private async requireDeskOrder(tenantId: string, orderId: string): Promise<void> {
    const rows = await this.pool.query(`SELECT 1 FROM mod_front_desk.front_desk_order_link WHERE tenant_id = $1 AND order_id = $2`, [
      tenantId,
      orderId,
    ]);
    if ((rows.rowCount ?? 0) === 0) throw new ApiException(404, 'NOT_FOUND');
  }

  private async assertLocation(tenantId: string, locationId: string): Promise<void> {
    const rows = await this.pool.query(`SELECT 1 FROM core_tenancy.location WHERE id = $1 AND tenant_id = $2`, [locationId, tenantId]);
    if ((rows.rowCount ?? 0) === 0) throw new ApiException(404, 'LOCATION_NOT_FOUND');
  }

  private async assertCoach(tenantId: string, coachProfileId: string): Promise<void> {
    if (!(await this.relationExists('mod_coaching.coach_profile'))) throw new ApiException(409, 'MODULE_NOT_ENABLED');
    const rows = await this.pool.query(`SELECT 1 FROM mod_coaching.coach_profile WHERE id = $1 AND tenant_id = $2`, [coachProfileId, tenantId]);
    if ((rows.rowCount ?? 0) === 0) throw new ApiException(404, 'COACH_NOT_FOUND');
  }

  private async bookingLabels(table: string, ids: string[]): Promise<Map<string, { customerLabel: string; checkInStatus: string; source: 'platform' | 'front_desk' }>> {
    const labels = new Map<string, { customerLabel: string; checkInStatus: string; source: 'platform' | 'front_desk' }>();
    if (ids.length === 0 || !(await this.relationExists(table))) return labels;
    const rows = await this.pool.query<{
      id: string;
      status: string;
      source: string | null;
      guest_name: string | null;
      user_name: string | null;
    }>(
      `SELECT booking.id, booking.status::text AS status, buyer_order.metadata->>'source' AS source,
              guest.display_name AS guest_name, users.display_name AS user_name
       FROM ${table} AS booking
       LEFT JOIN core_commerce."order" AS buyer_order ON buyer_order.id = booking.order_id
       LEFT JOIN mod_front_desk.front_desk_order_link AS link ON link.order_id = booking.order_id
       LEFT JOIN mod_front_desk.guest_customer AS guest ON guest.id = link.guest_customer_id
       LEFT JOIN core_identity.users AS users ON users.id = COALESCE(booking.buyer_user_id, buyer_order.buyer_user_id)
       WHERE booking.id = ANY($1::uuid[])`,
      [ids],
    );
    for (const row of rows.rows) {
      labels.set(row.id, {
        customerLabel: row.guest_name ?? row.user_name ?? '访客',
        checkInStatus: row.status === 'checked_in' ? 'checked_in' : 'booked',
        source: row.source === 'front_desk' ? 'front_desk' : 'platform',
      });
    }
    return labels;
  }

  private async relationExists(name: string, client?: PoolClient): Promise<boolean> {
    const executor = client ?? this.pool;
    const rows = await executor.query<{ name: string | null }>(`SELECT to_regclass($1) AS name`, [name]);
    return Boolean(rows.rows[0]?.name);
  }
}
