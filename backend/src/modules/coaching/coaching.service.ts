import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { orderCancelledSchema, orderPaidSchema } from '../../contracts/events/platform';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL, RESOLVED_MODULES } from '../../core/config/tokens';
import { CommerceService } from '../../core/commerce/commerce.service';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { EventBus } from '../../core/kernel/events/event-bus';
import {
  ExtensionRegistry,
  type BookingUsageSource,
  type CheckoutHoldContext,
  type CheckoutPriceInput,
  type CheckoutPricedLine,
} from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import type { RegisteredModule } from '../../core/kernel/registry';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import { seesAllCoachSchedules, type TenantContext } from '../../core/tenancy/tenancy.types';
import { dateRangeError, DISPLAY_TIMEZONE, displayLocal, isSlotMinutes, slotsAreContiguous } from '../scheduling/scheduling.policy';
import { BookingEngine, BOOKING_COLUMNS, type BookingKind, type BookingQuote, type BookingRecord } from '../scheduling/booking-engine.service';
import { BookingRulesService } from '../scheduling/booking-rules.service';
import { pageOf, parseListQuery, type ListQuery } from '../scheduling/booking-list';
import { freeCancelUntil, type PayMethod, type PrepaidMethod } from '../scheduling/booking-terms';
import { SchedulingService } from '../scheduling/scheduling.service';
import { lessonNoticeSource } from './coaching.notices';
import {
  HOLD_LIMIT_PER_HOUR,
  HOLD_TTL_SECONDS,
  LESSON_AWAITING,
  TOKEN_TTL_MS,
  isLessonType,
  lessonPriceFen,
  lessonSubtitle,
  lessonTitle,
  privateSlotPriceFen,
  type LessonType,
  withRating,
  withinLessonCheckInWindow,
} from './coaching.policy';
import { checkInUrl, signCheckInToken, tokenVersion, verifyCheckInToken, type CheckInClaims } from './coaching.token';
import { withCoachingTransaction } from './coaching.tx';
import { withTransaction } from '../../core/kernel/db/tx';

const WEAPONS = new Set(['foil', 'epee', 'sabre']);
const STAFF_SCHEDULE_ROLES = new Set(['owner', 'manager', 'front_desk', 'coach']);
const CHECKIN_ROLES = new Set(['owner', 'manager', 'front_desk']);
const CANCEL_ROLES = new Set(['owner', 'manager', 'front_desk']);
const PROFILE_EDITORS = new Set(['owner', 'manager']);
const COACH_PATCH_FIELDS = new Set(['bio', 'districtLabel', 'credential', 'yearsExperience']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const COACH_SQL = `SELECT p.id, p.tenant_id, p.staff_membership_id, p.sport_id, p.credential, p.years_experience,
            p.hourly_rate_fen, p.district_label, p.bio, p.rating_display::text AS rating_display, p.resource_id,
            p.allowed_slot_multiples, p.weapons, p.status::text AS status, p.created_at,
            m.user_id, m.role::text AS membership_role, m.status::text AS membership_status,
            u.display_name, s.name_zh AS sport_name_zh, s.name_en AS sport_name_en
     FROM mod_coaching.coach_profile AS p
     JOIN core_tenancy.staff_membership AS m ON m.id = p.staff_membership_id
     JOIN core_identity.users AS u ON u.id = m.user_id
     LEFT JOIN core_sports.sports AS s ON s.id = p.sport_id`;

interface CoachRow {
  id: string;
  tenant_id: string;
  staff_membership_id: string;
  sport_id: string;
  credential: string;
  years_experience: number;
  hourly_rate_fen: number;
  district_label: string;
  bio: string | null;
  rating_display: string | null;
  resource_id: string | null;
  allowed_slot_multiples: number[];
  weapons: string[];
  status: 'active' | 'inactive';
  created_at: Date;
  user_id: string;
  membership_role: string;
  membership_status: string;
  display_name: string | null;
  sport_name_zh: string | null;
  sport_name_en: string | null;
}

interface SnapshotLine {
  slotId: string;
  startAt: string;
  endAt: string;
  minutes: number;
  priceFen: number;
}

interface SlotSnapshot {
  coachName: string;
  sportId: string;
  lines: SnapshotLine[];
  totalFen: number;
}

interface HoldRow {
  id: string;
  tenant_id: string;
  coach_profile_id: string;
  buyer_user_id: string | null;
  member_id: string | null;
  lesson_booking_id: string;
  lesson_type: LessonType;
  order_id: string | null;
  slot_ids: string[];
  resource_id: string;
  price_fen: number;
  slot_snapshot: SlotSnapshot;
  status: 'open' | 'attached' | 'consumed' | 'released';
  created_at: Date;
  channel: 'app' | 'desk';
  cancel_cutoff_hours: number;
  location_id: string | null;
}

interface LessonQuote extends BookingQuote {
  quote: Quote;
  lessonType: LessonType;
}

const HOLD_ROW = `id, tenant_id, coach_profile_id, buyer_user_id, member_id, lesson_booking_id, lesson_type::text AS lesson_type,
              order_id, slot_ids, resource_id, price_fen, slot_snapshot, status::text AS status, created_at, channel,
              cancel_cutoff_hours, location_id`;

const LESSON_ROW = `id, tenant_id, coach_profile_id, buyer_user_id, member_id, lesson_type::text AS lesson_type, order_id,
              slot_ids, status::text AS status, checked_in_at, check_in_override, check_in_override_reason, created_at,
              pay_method, channel, cancel_cutoff_hours, total_fen, forfeited_at, waived_at, refund_authorized`;

interface BookingRow {
  id: string;
  tenant_id: string;
  coach_profile_id: string;
  buyer_user_id: string | null;
  member_id: string | null;
  lesson_type: LessonType;
  order_id: string | null;
  slot_ids: string[];
  status: 'confirmed' | 'checked_in' | 'cancelled';
  checked_in_at: Date | null;
  check_in_override: boolean;
  check_in_override_reason: string | null;
  created_at: Date;
  pay_method: PayMethod;
  channel: 'app' | 'desk';
  cancel_cutoff_hours: number;
  total_fen: number;
  forfeited_at: Date | null;
  waived_at: Date | null;
  refund_authorized: boolean;
}

interface QuotedSlot {
  id: string;
  resourceId: string;
  startAt: Date;
  endAt: Date;
  minutes: number;
  status: string;
  holdOrderId: string | null;
  priceFen: number;
  locationId: string;
  bookingRefId: string | null;
}

interface Quote {
  coach: CoachRow;
  slots: QuotedSlot[];
  snapshot: SlotSnapshot;
}

interface LoadedSlot {
  id: string;
  resourceId: string;
  tenantId: string;
  resourceType: string;
  slotMinutes: number;
  startAt: Date;
  endAt: Date;
  minutes: number;
  status: string;
  holdOrderId: string | null;
  locationId: string;
  bookingRefId: string | null;
}

interface CreateCoachInput {
  staffMembershipId: string;
  sportId: string;
  credential: string;
  yearsExperience: number;
  hourlyRateFen: number;
  districtLabel: string;
  bio?: string | null;
  ratingDisplay?: number | null;
  allowedSlotMultiples?: number[];
  weapons?: string[];
}

interface PatchCoachInput {
  sportId?: string;
  credential?: string;
  yearsExperience?: number;
  hourlyRateFen?: number;
  districtLabel?: string;
  bio?: string | null;
  ratingDisplay?: number | null;
  allowedSlotMultiples?: number[];
  weapons?: string[];
  status?: 'active' | 'inactive';
}

interface AvailabilityInput {
  locationId: string;
  slotMinutes?: number;
  rules: {
    dayOfWeek: number;
    startLocalTime: string;
    endLocalTime: string;
    effectiveFrom: string;
    effectiveTo?: string | null;
  }[];
  exceptions?: {
    localDate: string;
    closed: boolean;
    startLocalTime?: string | null;
    endLocalTime?: string | null;
    reason?: string;
  }[];
}

@Injectable()
export class CoachingService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(RESOLVED_MODULES) private readonly modules: readonly RegisteredModule[],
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
    this.extensions.registerBookingNotices(lessonNoticeSource(this.pool));
    this.extensions.registerRefundFollowUp({ id: 'coaching.refunds', run: () => this.engine.resumeRefunds(this.kind) });
    this.extensions.registerCoachProvisioner({ createCoach: (actor, input) => this.createCoach(actor, input) });
    this.extensions.registerBookingUsage(this.usage());
    this.extensions.registerDeskHold({
      lineType: 'lesson',
      createHold: (input) => this.createDeskHold(input),
    });
    this.extensions.registerDeskCheckIn({
      targetType: 'lesson_booking',
      checkIn: (actor, targetId) => this.staffCheckIn(actor, targetId),
    });
    this.events.subscribe({
      id: 'coaching.order-paid',
      moduleId: 'coaching',
      event: 'order.paid',
      handle: async (payload, _event, client) => {
        await this.onOrderPaid(payload, client as PoolClient);
      },
    });
    this.events.subscribe({
      id: 'coaching.order-cancelled',
      moduleId: 'coaching',
      event: 'order.cancelled',
      handle: async (payload, _event, client) => {
        await this.onOrderCancelled(payload, client as PoolClient);
      },
    });
  }

  async listCoaches(tenantId: string, weapon?: string): Promise<{ coaches: Record<string, unknown>[] }> {
    if (weapon !== undefined && !WEAPONS.has(weapon)) throw new ApiException(400, 'VALIDATION_FAILED');
    if (!(await this.tenantVerified(tenantId))) throw new ApiException(404, 'TENANT_NOT_FOUND');
    const rows = await this.pool.query<CoachRow>(
      `${COACH_SQL} WHERE p.tenant_id = $1 AND p.status = 'active' AND ($2::text IS NULL OR $2 = ANY(p.weapons))
       ORDER BY u.display_name NULLS LAST, p.id`,
      [tenantId, weapon ?? null],
    );
    const reviews = this.reviewsEnabled();
    return { coaches: rows.rows.map((row) => presentCoach(row, reviews, 'public')) };
  }

  async getCoach(coachProfileId: string): Promise<Record<string, unknown>> {
    const coach = await this.loadCoach(coachProfileId);
    if (!coach || coach.status !== 'active' || !(await this.tenantVerified(coach.tenant_id))) throw new ApiException(404, 'COACH_NOT_FOUND');
    return presentCoach(coach, this.reviewsEnabled(), 'public');
  }

  async listSlots(coachProfileId: string, from?: string, to?: string): Promise<Record<string, unknown>> {
    const coach = await this.loadCoach(coachProfileId);
    if (!coach || coach.status !== 'active' || !coach.resource_id || !(await this.tenantVerified(coach.tenant_id))) {
      throw new ApiException(404, 'COACH_NOT_FOUND');
    }
    const range = readRange(from, to);
    const slots = await this.pool.query<{ id: string; start_at: Date; end_at: Date; status: string }>(
      `SELECT id, start_at, end_at, status::text AS status
       FROM mod_scheduling.slot
       WHERE resource_id = $1 AND tenant_id = $2 AND status = 'free' AND start_at >= $3 AND start_at < $4
       ORDER BY start_at, id`,
      [coach.resource_id, coach.tenant_id, range.start, range.end],
    );
    return {
      timezone: DISPLAY_TIMEZONE,
      coachProfileId: coach.id,
      slots: slots.rows.map((slot) => ({
        id: slot.id,
        startAt: slot.start_at.toISOString(),
        endAt: slot.end_at.toISOString(),
        status: slot.status,
        displayLocal: displayLocal(slot.start_at, slot.end_at),
      })),
    };
  }

  async createCoach(actor: TenantContext, input: CreateCoachInput): Promise<Record<string, unknown>> {
    if (!PROFILE_EDITORS.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    await this.tenancy.assertOperational(actor.tenantId);
    const multiples = normalizeMultiples(input.allowedSlotMultiples);
    const weapons = [...new Set(input.weapons ?? [])];
    assertWeapons(input.sportId, weapons);
    const id = randomUUID();
    try {
      await withCoachingTransaction(this.pool, actor.tenantId, async (client) => {
        const membership = await client.query<{ user_id: string; role: string; status: string }>(
          `SELECT user_id, role::text AS role, status::text AS status
           FROM core_tenancy.staff_membership WHERE id = $1 AND tenant_id = $2`,
          [input.staffMembershipId, actor.tenantId],
        );
        const member = membership.rows[0];
        if (!member) throw new ApiException(404, 'COACH_NOT_FOUND');
        if (member.role !== 'coach' || member.status !== 'active') throw new ApiException(403, 'FORBIDDEN');
        const sport = await client.query(`SELECT 1 FROM core_sports.sports WHERE id = $1`, [input.sportId]);
        if ((sport.rowCount ?? 0) === 0) throw new ApiException(404, 'SPORT_NOT_FOUND');
        await client.query(
          `INSERT INTO mod_coaching.coach_profile
            (id, tenant_id, staff_membership_id, sport_id, credential, years_experience, hourly_rate_fen,
             district_label, bio, rating_display, allowed_slot_multiples, weapons, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::int[], $12::text[], 'active')`,
          [
            id,
            actor.tenantId,
            input.staffMembershipId,
            input.sportId,
            input.credential,
            input.yearsExperience,
            input.hourlyRateFen,
            input.districtLabel,
            input.bio ?? null,
            input.ratingDisplay ?? null,
            multiples,
            weapons,
          ],
        );
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ApiException(409, 'CONFLICT');
      throw error;
    }
    const created = await this.loadCoach(id);
    if (!created) throw new ApiException(500, 'INTERNAL_ERROR');
    return presentCoach(created, this.reviewsEnabled(), 'staff');
  }

  async patchCoach(actor: TenantContext, coachProfileId: string, input: PatchCoachInput): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    const coach = await this.loadCoach(coachProfileId);
    if (!coach || coach.tenant_id !== actor.tenantId) throw new ApiException(404, 'COACH_NOT_FOUND');
    if (actor.role === 'coach') {
      if (coach.user_id !== actor.userId) throw new ApiException(403, 'FORBIDDEN');
      if (Object.keys(input).some((key) => !COACH_PATCH_FIELDS.has(key))) throw new ApiException(403, 'FORBIDDEN');
    } else if (!PROFILE_EDITORS.has(actor.role)) {
      throw new ApiException(403, 'FORBIDDEN');
    }
    const multiples = input.allowedSlotMultiples === undefined ? null : normalizeMultiples(input.allowedSlotMultiples);
    if (input.sportId) {
      const sport = await this.pool.query(`SELECT 1 FROM core_sports.sports WHERE id = $1`, [input.sportId]);
      if ((sport.rowCount ?? 0) === 0) throw new ApiException(404, 'SPORT_NOT_FOUND');
    }
    const weapons = input.weapons === undefined ? null : [...new Set(input.weapons)];
    assertWeapons(input.sportId ?? coach.sport_id, weapons ?? coach.weapons);
    await withCoachingTransaction(this.pool, actor.tenantId, async (client) => {
      await client.query(
        `UPDATE mod_coaching.coach_profile
         SET weapons = COALESCE($14::text[], weapons),
             sport_id = COALESCE($2, sport_id),
             credential = COALESCE($3, credential),
             years_experience = COALESCE($4, years_experience),
             hourly_rate_fen = COALESCE($5, hourly_rate_fen),
             district_label = COALESCE($6, district_label),
             bio = CASE WHEN $7::boolean THEN $8 ELSE bio END,
             rating_display = CASE WHEN $9::boolean THEN $10 ELSE rating_display END,
             allowed_slot_multiples = COALESCE($11::int[], allowed_slot_multiples),
             status = COALESCE($12::mod_coaching.coach_status, status)
         WHERE id = $1 AND tenant_id = $13`,
        [
          coach.id,
          input.sportId ?? null,
          input.credential ?? null,
          input.yearsExperience ?? null,
          input.hourlyRateFen ?? null,
          input.districtLabel ?? null,
          input.bio !== undefined,
          input.bio ?? null,
          input.ratingDisplay !== undefined,
          input.ratingDisplay ?? null,
          multiples,
          input.status ?? null,
          actor.tenantId,
          weapons,
        ],
      );
    });
    const updated = await this.loadCoach(coach.id);
    if (!updated) throw new ApiException(404, 'COACH_NOT_FOUND');
    return presentCoach(updated, this.reviewsEnabled(), 'staff');
  }

  async saveAvailability(actor: TenantContext, coachProfileId: string, input: AvailabilityInput): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    const coach = await this.loadCoach(coachProfileId);
    if (!coach || coach.tenant_id !== actor.tenantId) throw new ApiException(404, 'COACH_NOT_FOUND');
    if (actor.role === 'coach') {
      if (coach.user_id !== actor.userId) throw new ApiException(403, 'FORBIDDEN');
    } else if (!PROFILE_EDITORS.has(actor.role)) {
      throw new ApiException(403, 'FORBIDDEN');
    }
    const minutes = input.slotMinutes ?? 60;
    if (!isSlotMinutes(minutes)) throw new ApiException(400, 'VALIDATION_FAILED');
    const location = await this.pool.query(`SELECT 1 FROM core_tenancy.location WHERE id = $1 AND tenant_id = $2`, [
      input.locationId,
      actor.tenantId,
    ]);
    if ((location.rowCount ?? 0) === 0) throw new ApiException(404, 'LOCATION_NOT_FOUND');
    let resourceId = coach.resource_id ?? (await this.findCoachResource(coach.tenant_id, coach.user_id));
    const resourceName = coach.display_name?.trim().slice(0, 80) || '教练';
    if (!resourceId) {
      const created = await this.scheduling.createResource(actor, {
        locationId: input.locationId,
        type: 'coach',
        name: resourceName,
        slotMinutes: minutes,
        sportId: coach.sport_id,
        coachUserId: coach.user_id,
      });
      resourceId = String(created.id);
    } else {
      const updated = await this.pool.query(
        `UPDATE mod_scheduling.resource
         SET slot_minutes = $2, location_id = $3, sport_id = $4, name = $5, updated_at = now()
         WHERE id = $1 AND tenant_id = $6 AND type = 'coach'`,
        [resourceId, minutes, input.locationId, coach.sport_id, resourceName, actor.tenantId],
      );
      if ((updated.rowCount ?? 0) === 0) throw new ApiException(404, 'RESOURCE_NOT_FOUND');
    }
    await this.scheduling.replaceAvailability(actor, resourceId, {
      rules: input.rules.map((rule) => ({ ...rule, effectiveTo: rule.effectiveTo ?? null })),
      exceptions: input.exceptions?.map((exception) => ({
        localDate: exception.localDate,
        closed: exception.closed,
        startLocalTime: exception.startLocalTime ?? null,
        endLocalTime: exception.endLocalTime ?? null,
        reason: exception.reason,
      })),
    });
    await withCoachingTransaction(this.pool, actor.tenantId, async (client) => {
      await client.query(`UPDATE mod_coaching.coach_profile SET resource_id = $2 WHERE id = $1 AND tenant_id = $3`, [
        coach.id,
        resourceId,
        actor.tenantId,
      ]);
    });
    return { coachProfileId: coach.id, resourceId, resourceType: 'coach', slotMinutes: minutes };
  }

  async createDeskHold(input: {
    buyerUserId: string | null;
    coachProfileId?: string;
    lessonType?: string;
    slotIds: string[];
    memberId?: string;
  }): Promise<{ holdId: string }> {
    if (!input.coachProfileId || !input.lessonType) throw new ApiException(400, 'VALIDATION_FAILED');
    if (input.buyerUserId) {
      await this.limits.hit(`coaching:hold:${input.buyerUserId}`, HOLD_LIMIT_PER_HOUR, 60 * 60 * 1000, 'RATE_LIMITED');
    } else if (input.memberId) {
      throw new ApiException(400, 'VALIDATION_FAILED');
    }
    // Front desk: no venue booking limits and no forfeit, whoever the buyer is.
    const held = await this.insertHold(
      input.buyerUserId,
      {
        coachProfileId: input.coachProfileId,
        lessonType: input.lessonType,
        slotIds: input.slotIds,
        slotMultiple: input.slotIds.length,
        memberId: input.memberId,
      },
      'desk',
    );
    return { holdId: String(held.holdId) };
  }

  async createHold(
    buyerUserId: string,
    input: { coachProfileId: string; lessonType: string; slotIds: string[]; slotMultiple: number; memberId?: string },
  ): Promise<Record<string, unknown>> {
    await this.limits.hit(`coaching:hold:${buyerUserId}`, HOLD_LIMIT_PER_HOUR, 60 * 60 * 1000, 'RATE_LIMITED');
    return this.rules.withBookerLock(buyerUserId, () => this.insertHold(buyerUserId, input, 'app'));
  }

  private async insertHold(
    buyerUserId: string | null,
    input: { coachProfileId: string; lessonType: string; slotIds: string[]; slotMultiple: number; memberId?: string },
    channel: 'app' | 'desk',
  ): Promise<Record<string, unknown>> {
    if (!isLessonType(input.lessonType)) throw new ApiException(400, 'LESSON_TYPE_INVALID');
    if (new Set(input.slotIds).size !== input.slotIds.length || input.slotIds.length !== input.slotMultiple || input.slotMultiple < 1) {
      throw new ApiException(400, 'VALIDATION_FAILED');
    }
    if (buyerUserId) await this.assertMember(buyerUserId, input.memberId);
    const quoted = await this.quote(input.coachProfileId, input.lessonType, input.slotIds, input.slotMultiple);
    if (quoted.slots.some((slot) => slot.status !== 'free')) throw new ApiException(409, 'SLOT_UNAVAILABLE');
    const createdAt = new Date();
    const id = randomUUID();
    const lessonBookingId = randomUUID();
    const locationId = quoted.slots[0]?.locationId as string;
    const startAt = quoted.slots[0]?.startAt as Date;
    const rules =
      channel === 'app' && buyerUserId
        ? await this.rules.assertAppBooking({ tenantId: quoted.coach.tenant_id, locationId, userId: buyerUserId, startAt })
        : await this.rules.rulesFor(quoted.coach.tenant_id, locationId);
    await withCoachingTransaction(this.pool, quoted.coach.tenant_id, async (client) => {
      await client.query(
        `INSERT INTO mod_coaching.lesson_hold
          (id, tenant_id, coach_profile_id, buyer_user_id, member_id, lesson_booking_id, lesson_type,
           slot_ids, resource_id, price_fen, slot_snapshot, status, created_at, channel, cancel_cutoff_hours, location_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::uuid[], $9, $10, $11::jsonb, 'open', $12, $13, $14, $15)`,
        [
          id,
          quoted.coach.tenant_id,
          quoted.coach.id,
          buyerUserId,
          input.memberId ?? null,
          lessonBookingId,
          input.lessonType,
          quoted.slots.map((slot) => slot.id),
          quoted.slots[0]?.resourceId,
          quoted.snapshot.totalFen,
          JSON.stringify(quoted.snapshot),
          createdAt,
          channel,
          rules.cancelCutoffHours,
          locationId,
        ],
      );
    });
    return {
      holdId: id,
      totalFen: quoted.snapshot.totalFen,
      expiresAt: new Date(createdAt.getTime() + HOLD_TTL_SECONDS * 1000).toISOString(),
      cancelCutoffHours: rules.cancelCutoffHours,
      freeCancelUntil: freeCancelUntil(startAt, rules.cancelCutoffHours).toISOString(),
    };
  }

  async quoteBooking(
    userId: string,
    input: { coachProfileId: string; lessonType: string; slotIds: string[]; memberId?: string },
  ): Promise<Record<string, unknown>> {
    await this.assertMember(userId, input.memberId);
    const quote = await this.quoteLesson(input.coachProfileId, input.lessonType, input.slotIds);
    const methods: PayMethod[] = ['online', 'member_card'];
    if (quote.lessonType === 'private') methods.push('package');
    return this.engine.terms({ kind: this.kind, userId, quote, memberId: input.memberId, methods });
  }

  async bookPrepaid(
    userId: string,
    idempotencyKey: string,
    input: {
      coachProfileId: string;
      lessonType: string;
      slotIds: string[];
      memberId?: string;
      payMethod: PrepaidMethod;
      expectedTotalFen?: number;
    },
  ): Promise<Record<string, unknown>> {
    if (input.payMethod === 'package') {
      if (input.lessonType !== 'private') throw new ApiException(400, 'PAY_METHOD_NOT_ALLOWED');
      if (!input.memberId) throw new ApiException(400, 'VALIDATION_FAILED');
    }
    await this.assertMember(userId, input.memberId);
    const id = await this.engine.createPrepaid(this.kind, {
      userId,
      idempotencyKey,
      payMethod: input.payMethod,
      memberId: input.memberId ?? null,
      expectedTotalFen: input.expectedTotalFen,
      request: [input.coachProfileId, input.lessonType, [...input.slotIds].sort(), input.memberId ?? null, input.payMethod],
      quote: () => this.quoteLesson(input.coachProfileId, input.lessonType, input.slotIds),
    });
    return this.presentById(id);
  }

  async cancellationQuote(userId: string, bookingId: string, tenantHeader?: string): Promise<Record<string, unknown>> {
    return this.engine.cancellationQuote(this.kind, userId, bookingId, await this.engine.staffFrom(userId, tenantHeader));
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

  async refundPolicy(orderLine: { refId: string | null; amountFen: number; refundedFen: number }): Promise<{ refundable: boolean; maxFen?: number }> {
    const booking = orderLine.refId ? await this.loadBooking(orderLine.refId) : null;
    const remaining = Math.max(0, orderLine.amountFen - orderLine.refundedFen);
    // Only a cancel or waiver that this module authorised returns lesson money.
    if (!booking?.refund_authorized || remaining <= 0) return { refundable: false, maxFen: 0 };
    return { refundable: true, maxFen: remaining };
  }

  async priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    if (input.quantity !== 1 || !input.refId) throw new Error('lesson line is invalid');
    const hold = await this.loadHold(input.refId);
    if (!hold || (hold.status !== 'open' && hold.status !== 'attached') || hold.buyer_user_id !== input.buyerUserId) {
      throw new Error('lesson hold is missing');
    }
    if (expired(hold.created_at)) throw new Error('lesson hold expired');
    const quoted = await this.quote(hold.coach_profile_id, hold.lesson_type, hold.slot_ids, hold.slot_ids.length);
    await withCoachingTransaction(this.pool, hold.tenant_id, async (client) => {
      await client.query(
        `UPDATE mod_coaching.lesson_hold
         SET price_fen = $2, slot_snapshot = $3::jsonb, slot_ids = $4::uuid[], resource_id = $5
         WHERE id = $1 AND tenant_id = $6 AND status IN ('open', 'attached')`,
        [
          hold.id,
          quoted.snapshot.totalFen,
          JSON.stringify(quoted.snapshot),
          quoted.slots.map((slot) => slot.id),
          quoted.slots[0]?.resourceId,
          hold.tenant_id,
        ],
      );
    });
    const start = new Date(quoted.snapshot.lines[0]?.startAt ?? 0);
    const end = new Date(quoted.snapshot.lines[quoted.snapshot.lines.length - 1]?.endAt ?? 0);
    return {
      unitPriceFen: quoted.snapshot.totalFen,
      title: lessonTitle(hold.lesson_type, quoted.snapshot.coachName),
      subtitle: lessonSubtitle(quoted.snapshot.coachName, start, end),
      displayStatus: LESSON_AWAITING,
      autoFulfill: false,
      holdTtlSeconds: HOLD_TTL_SECONDS,
      refType: 'lesson_booking',
      refId: hold.lesson_booking_id,
      memberId: hold.member_id,
      metadata: {
        bookingRef: { type: 'lesson_booking', id: hold.lesson_booking_id },
        holdId: hold.id,
        tenantId: hold.tenant_id,
        coachProfileId: hold.coach_profile_id,
        resourceId: quoted.slots[0]?.resourceId ?? hold.resource_id,
        slotIds: quoted.slots.map((slot) => slot.id),
        lessonType: hold.lesson_type,
      },
    };
  }

  async holdLine(refId: string, context: CheckoutHoldContext | undefined): Promise<void> {
    if (!context?.orderId || !context.expiresAt) throw new Error('missing hold context');
    const hold = await this.loadHold(refId);
    if (!hold || (hold.status !== 'open' && hold.status !== 'attached')) throw new Error('lesson hold is missing');
    if (expired(hold.created_at)) throw new ApiException(409, 'HOLD_EXPIRED');
    if (hold.order_id && hold.order_id !== context.orderId) throw new Error('hold is already attached');
    if (hold.order_id === context.orderId && (await this.countHeld(hold.slot_ids, context.orderId)) === hold.slot_ids.length) return;
    const orderId = context.orderId;
    const expiresAt = context.expiresAt;
    const attach = async (): Promise<void> => {
      const quoted = await this.quote(hold.coach_profile_id, hold.lesson_type, hold.slot_ids, hold.slot_ids.length);
      if (quoted.slots.some((slot) => slot.status !== 'free')) throw new ApiException(409, 'SLOT_UNAVAILABLE');
      await this.bindOrder(hold, orderId);
      try {
        await this.scheduling.holdSlots({ slotIds: hold.slot_ids, orderId, expiresAt });
      } catch (error) {
        await this.scheduling.releaseSlots(orderId).catch(() => undefined);
        await this.clearOrder(hold);
        throw error;
      }
    };
    const buyer = hold.buyer_user_id;
    const locationId = hold.location_id;
    if (hold.channel !== 'app' || !buyer || !locationId) return attach();
    await this.rules.withBookerLock(buyer, async () => {
      await this.rules.assertAppBooking({
        tenantId: hold.tenant_id,
        locationId,
        userId: buyer,
        startAt: new Date(hold.slot_snapshot.lines[0]?.startAt ?? 0),
        excludeId: hold.lesson_booking_id,
      });
      await attach();
    });
  }

  async confirmLine(refId: string, orderId: string): Promise<void> {
    const hold = await this.loadHold(refId);
    if (!hold || hold.status !== 'attached' || hold.order_id !== orderId) throw new Error('lesson hold is missing');
    if ((await this.countHeld(hold.slot_ids, orderId)) !== hold.slot_ids.length) throw new Error('lesson slots are not held');
  }

  async releaseLine(refId: string): Promise<void> {
    const hold = await this.loadHold(refId);
    if (!hold || hold.status === 'released' || hold.status === 'consumed' || !hold.order_id) return;
    await this.scheduling.releaseSlots(hold.order_id);
    await this.markReleased(hold);
  }

  async listMine(userId: string, query: ListQuery): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
    await this.limits.hit(`coaching:mine:${userId}`, 60, 60_000, 'RATE_LIMITED');
    const { upcoming, limit, cursor } = parseListQuery(query);
    const rows = await this.pool.query<BookingRow & { sort_at: Date; location_id: string | null; location_name: string | null; coach_name: string | null }>(
      `SELECT b.*, b.lesson_type::text AS lesson_type, b.status::text AS status, COALESCE(b.start_at, b.created_at) AS sort_at,
              loc.name AS location_name, u.display_name AS coach_name
       FROM mod_coaching.lesson_booking AS b
       LEFT JOIN core_tenancy.location AS loc ON loc.id = b.location_id
       LEFT JOIN mod_coaching.coach_profile AS p ON p.id = b.coach_profile_id
       LEFT JOIN core_tenancy.staff_membership AS m ON m.id = p.staff_membership_id
       LEFT JOIN core_identity.users AS u ON u.id = m.user_id
       WHERE b.buyer_user_id = $1
         AND (b.status <> 'cancelled' AND COALESCE(b.end_at, b.created_at) > now()) = $2
         AND ($3::timestamptz IS NULL OR (COALESCE(b.start_at, b.created_at), b.id) ${upcoming ? '>' : '<'} ($3::timestamptz, $4::uuid))
       ORDER BY sort_at ${upcoming ? 'ASC' : 'DESC'}, b.id ${upcoming ? 'ASC' : 'DESC'}
       LIMIT $5`,
      [userId, upcoming, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
    );
    const { page, nextCursor } = pageOf(rows.rows, limit, (row) => row.sort_at);
    const items = await Promise.all(
      page.map(async (row) => ({
        ...(await this.presentBooking(row)),
        coachName: row.coach_name,
        locationId: row.location_id,
        locationName: row.location_name,
      })),
    );
    return { items, nextCursor };
  }

  async getBooking(userId: string, bookingId: string, tenantHeader?: string): Promise<Record<string, unknown>> {
    const booking = await this.loadBooking(bookingId);
    if (!booking) throw new ApiException(404, 'NOT_FOUND');
    if (booking.buyer_user_id === userId) return this.presentBooking(booking);
    const actor = await this.requireStaff(userId, tenantHeader);
    if (actor.tenantId !== booking.tenant_id || !STAFF_SCHEDULE_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    return this.presentBooking(booking);
  }

  async cancel(
    userId: string,
    bookingId: string,
    tenantHeader?: string,
    options: { acknowledgeForfeit?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    const booking = await this.loadBooking(bookingId);
    if (!booking) throw new ApiException(404, 'NOT_FOUND');
    const staff = tenantHeader ? await this.requireStaff(userId, tenantHeader) : null;
    if (staff) {
      if (staff.tenantId !== booking.tenant_id || !CANCEL_ROLES.has(staff.role)) throw new ApiException(403, 'FORBIDDEN');
    } else if (booking.buyer_user_id !== userId) {
      throw new ApiException(404, 'NOT_FOUND');
    }
    if (booking.status === 'checked_in') throw new ApiException(409, 'CONFLICT');
    await this.engine.cancel(this.kind, userId, bookingId, staff, options);
    return this.presentById(bookingId);
  }

  async schedule(actor: TenantContext, from?: string, to?: string): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    if (!STAFF_SCHEDULE_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    const range = readRange(from, to);
    const loaded = await this.pool.query<CoachRow>(`${COACH_SQL} WHERE p.tenant_id = $1 ORDER BY u.display_name NULLS LAST, p.id`, [
      actor.tenantId,
    ]);
    const coaches = seesAllCoachSchedules(actor.role) ? loaded.rows : loaded.rows.filter((row) => row.user_id === actor.userId);
    const resourceIds = coaches.map((coach) => coach.resource_id).filter((id): id is string => Boolean(id));
    const coachIds = coaches.map((coach) => coach.id);
    const rangeSlots = resourceIds.length
      ? await this.pool.query<{ id: string; resource_id: string; start_at: Date; end_at: Date; status: string }>(
          `SELECT id, resource_id, start_at, end_at, status::text AS status
           FROM mod_scheduling.slot
           WHERE resource_id = ANY($1::uuid[]) AND start_at >= $2 AND start_at < $3
           ORDER BY start_at, id`,
          [resourceIds, range.start, range.end],
        )
      : { rows: [] as { id: string; resource_id: string; start_at: Date; end_at: Date; status: string }[] };
    const bookings = coachIds.length
      ? (
          await this.pool.query<BookingRow>(
            `SELECT ${LESSON_ROW}
             FROM mod_coaching.lesson_booking
             WHERE coach_profile_id = ANY($1::uuid[]) AND status <> 'cancelled'
             ORDER BY created_at, id`,
            [coachIds],
          )
        ).rows
      : [];
    const slotIds = [...new Set(bookings.flatMap((booking) => booking.slot_ids))];
    const times = await this.loadSlotTimes(slotIds);
    // The coach has to know who is coming; class rosters already show staff these names.
    const memberIds = bookings.flatMap((booking) => (booking.member_id ? [booking.member_id] : []));
    const names = memberIds.length
      ? await this.pool.query<{ id: string; display_name: string }>(`SELECT id, display_name FROM core_profiles.members WHERE id = ANY($1::uuid[])`, [memberIds])
      : { rows: [] as { id: string; display_name: string }[] };
    const nameOf = new Map(names.rows.map((row) => [row.id, row.display_name]));
    return {
      timezone: DISPLAY_TIMEZONE,
      from,
      to,
      coaches: coaches.map((coach) => ({
        coachProfileId: coach.id,
        resourceId: coach.resource_id,
        displayName: coach.display_name,
        sportId: coach.sport_id,
        slots: rangeSlots.rows
          .filter((slot) => slot.resource_id === coach.resource_id)
          .map((slot) => ({
            id: slot.id,
            startAt: slot.start_at.toISOString(),
            endAt: slot.end_at.toISOString(),
            status: slot.status,
            displayLocal: displayLocal(slot.start_at, slot.end_at),
          })),
        bookings: bookings
          .filter((booking) => booking.coach_profile_id === coach.id && bookingOverlaps(booking, times, range))
          .map((booking) => ({
            ...presentScheduleBooking(booking, times),
            memberName: (booking.member_id && nameOf.get(booking.member_id)) || null,
          })),
      })),
    };
  }

  async checkInQr(userId: string, bookingId: string): Promise<{ payload: string }> {
    const booking = await this.loadBooking(bookingId);
    if (!booking || booking.buyer_user_id !== userId || booking.status !== 'confirmed') throw new ApiException(404, 'NOT_FOUND');
    const window = await this.slotWindow(booking.slot_ids);
    if (!window) throw new ApiException(400, 'CHECKIN_INVALID');
    const version = tokenVersion(new Date());
    const token = signCheckInToken(this.env.CHECKIN_TOKEN_SECRET, {
      bookingId: booking.id,
      tenantId: booking.tenant_id,
      slotStart: window.start.toISOString(),
      version,
    });
    await withCoachingTransaction(this.pool, booking.tenant_id, async (client) => {
      await client.query(
        `INSERT INTO mod_coaching.check_in_token (id, booking_id, version, expires_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (booking_id, version) DO NOTHING`,
        [randomUUID(), booking.id, version, new Date(Date.now() + TOKEN_TTL_MS)],
      );
    });
    return { payload: checkInUrl(token) };
  }

  async checkIn(userId: string, bookingId: string, token: string | undefined, tenantHeader?: string): Promise<Record<string, unknown>> {
    if (token) return this.checkInToken(bookingId, token);
    const actor = await this.requireStaff(userId, tenantHeader);
    return this.staffCheckIn(actor, bookingId);
  }

  async overrideCheckIn(actor: TenantContext, bookingId: string, reason: string): Promise<Record<string, unknown>> {
    if (!CHECKIN_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    const trimmed = reason.trim();
    if (!trimmed) throw new ApiException(400, 'VALIDATION_FAILED');
    await this.limits.hit(`coaching:checkin:${bookingId}`, 10, 60_000, 'RATE_LIMITED');
    const booking = await this.loadBooking(bookingId);
    if (!booking || booking.tenant_id !== actor.tenantId) throw new ApiException(404, 'NOT_FOUND');
    if (booking.status === 'checked_in') return this.presentBooking(booking);
    if (booking.status !== 'confirmed') throw new ApiException(400, 'CHECKIN_INVALID');
    await this.markCheckedIn(booking, null, { reason: trimmed, membershipId: actor.membershipId, actorId: actor.userId });
    await withTransaction(this.pool, (client) =>
      this.rules.voidStrike(client, booking.tenant_id, 'lesson_booking', booking.id, { membershipId: actor.membershipId, reason: trimmed }),
    );
    if (booking.order_id) await this.commerce.markOrderFulfilled(booking.order_id);
    return this.presentBooking((await this.loadBooking(booking.id)) ?? booking);
  }

  private async checkInToken(bookingId: string, token: string): Promise<Record<string, unknown>> {
    const claims = verifyCheckInToken(this.env.CHECKIN_TOKEN_SECRET, token);
    if (!claims || claims.bookingId !== bookingId) throw new ApiException(400, 'CHECKIN_INVALID');
    await this.limits.hit(`coaching:checkin:${claims.bookingId}`, 10, 60_000, 'RATE_LIMITED');
    const booking = await this.loadBooking(claims.bookingId);
    const window = booking ? await this.slotWindow(booking.slot_ids) : null;
    if (!booking || !window || booking.tenant_id !== claims.tenantId || window.start.toISOString() !== claims.slotStart) {
      throw new ApiException(400, 'CHECKIN_INVALID');
    }
    if (booking.status === 'checked_in') return this.presentBooking(booking);
    if (booking.status !== 'confirmed') throw new ApiException(400, 'CHECKIN_INVALID');
    if (!withinLessonCheckInWindow(new Date(), window.start, window.end)) throw new ApiException(409, 'CHECKIN_OUTSIDE_WINDOW');
    await this.markCheckedIn(booking, claims, null);
    if (booking.order_id) await this.commerce.markOrderFulfilled(booking.order_id);
    return this.presentBooking((await this.loadBooking(booking.id)) ?? booking);
  }

  private async staffCheckIn(actor: TenantContext, bookingId: string): Promise<Record<string, unknown>> {
    if (!CHECKIN_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    await this.limits.hit(`coaching:checkin:${bookingId}`, 10, 60_000, 'RATE_LIMITED');
    const booking = await this.loadBooking(bookingId);
    if (!booking || booking.tenant_id !== actor.tenantId) throw new ApiException(404, 'NOT_FOUND');
    if (booking.status === 'checked_in') return this.presentBooking(booking);
    if (booking.status !== 'confirmed') throw new ApiException(400, 'CHECKIN_INVALID');
    const window = await this.slotWindow(booking.slot_ids);
    if (!window || !withinLessonCheckInWindow(new Date(), window.start, window.end)) {
      throw new ApiException(409, 'CHECKIN_OUTSIDE_WINDOW');
    }
    await this.markCheckedIn(booking, null, null);
    if (booking.order_id) await this.commerce.markOrderFulfilled(booking.order_id);
    return this.presentBooking((await this.loadBooking(booking.id)) ?? booking);
  }

  private async onOrderPaid(payload: unknown, client: PoolClient): Promise<void> {
    const event = orderPaidSchema.parse(payload);
    for (const line of event.lines) {
      if (line.lineType !== 'lesson' || !line.refId) continue;
      await this.confirmPaid(event.orderId, event.buyerUserId, line.refId, client);
    }
  }

  private async onOrderCancelled(payload: unknown, client: PoolClient): Promise<void> {
    const event = orderCancelledSchema.parse(payload);
    const hold = await this.loadHoldByOrder(event.orderId);
    if (!hold || hold.status === 'consumed' || hold.status === 'released') return;
    await this.scheduling.releaseSlots(event.orderId);
    await client.query(
      `UPDATE mod_coaching.lesson_hold SET status = 'released'
       WHERE id = $1 AND tenant_id = $2 AND status IN ('open', 'attached')`,
      [hold.id, hold.tenant_id],
    );
  }

  private async confirmPaid(orderId: string, buyerUserId: string | null, lessonBookingId: string, client: PoolClient): Promise<void> {
    const existing = await client.query(`SELECT 1 FROM mod_coaching.lesson_booking WHERE id = $1`, [lessonBookingId]);
    if ((existing.rowCount ?? 0) > 0) return;
    const hold = await this.loadHold(lessonBookingId);
    if (!hold || hold.buyer_user_id !== buyerUserId || hold.lesson_booking_id !== lessonBookingId) {
      throw new Error('lesson hold is missing');
    }
    let slots = await this.loadSlotRefs(hold.slot_ids);
    if (!slotsBookedFor(slots, hold.slot_ids, lessonBookingId)) {
      await this.scheduling.confirmSlots(orderId, { type: 'lesson_booking', id: lessonBookingId }, hold.slot_ids);
      slots = await this.loadSlotRefs(hold.slot_ids);
    }
    if (!slotsBookedFor(slots, hold.slot_ids, lessonBookingId)) throw new Error('lesson slots were not confirmed');
    const inserted = await client.query(
      `INSERT INTO mod_coaching.lesson_booking
        (id, tenant_id, coach_profile_id, buyer_user_id, member_id, lesson_type, order_id, slot_ids, status,
         channel, cancel_cutoff_hours, location_id, total_fen, start_at, end_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::uuid[], 'confirmed', $9, $10, $11, $12, $13, $14)
       ON CONFLICT (id) DO NOTHING`,
      [
        lessonBookingId,
        hold.tenant_id,
        hold.coach_profile_id,
        hold.buyer_user_id,
        hold.member_id,
        hold.lesson_type,
        orderId,
        hold.slot_ids,
        hold.channel,
        hold.cancel_cutoff_hours,
        hold.location_id,
        hold.price_fen,
        hold.slot_snapshot.lines[0]?.startAt ?? null,
        hold.slot_snapshot.lines[hold.slot_snapshot.lines.length - 1]?.endAt ?? null,
      ],
    );
    await client.query(
      `UPDATE mod_coaching.lesson_hold SET status = 'consumed', order_id = $2
       WHERE id = $1 AND tenant_id = $3 AND status <> 'released'`,
      [hold.id, orderId, hold.tenant_id],
    );
    if ((inserted.rowCount ?? 0) === 0) return;
    await this.events.publish(
      'lesson.booked',
      {
        lessonBookingId,
        tenantId: hold.tenant_id,
        coachProfileId: hold.coach_profile_id,
        buyerUserId: hold.buyer_user_id,
        lessonType: hold.lesson_type,
        slotIds: hold.slot_ids,
        orderId,
        payMethod: 'online',
        startAt: hold.slot_snapshot.lines[0]?.startAt,
      },
      client,
    );
  }

  private async quote(coachProfileId: string, lessonType: LessonType, slotIds: string[], slotMultiple: number): Promise<Quote> {
    const coach = await this.loadCoach(coachProfileId);
    if (!coach || coach.status !== 'active' || coach.membership_role !== 'coach' || coach.membership_status !== 'active') {
      throw new ApiException(404, 'COACH_NOT_FOUND');
    }
    await this.tenancy.assertOperational(coach.tenant_id);
    if (!coach.resource_id) throw new ApiException(409, 'SLOT_UNAVAILABLE');
    if (!coach.allowed_slot_multiples.includes(slotMultiple)) throw new ApiException(400, 'VALIDATION_FAILED');
    const loaded = await this.loadSlots(slotIds);
    if (loaded.length !== slotIds.length) throw new ApiException(409, 'SLOT_UNAVAILABLE');
    if (
      loaded.some(
        (slot) =>
          slot.tenantId !== coach.tenant_id ||
          slot.resourceId !== coach.resource_id ||
          slot.resourceType !== 'coach' ||
          slot.minutes !== slot.slotMinutes,
      )
    ) {
      throw new ApiException(409, 'SLOT_UNAVAILABLE');
    }
    if (!slotsAreContiguous(loaded.map((slot) => ({ resourceId: slot.resourceId, startAt: slot.startAt, endAt: slot.endAt })))) {
      throw new ApiException(400, 'SLOT_NOT_CONTIGUOUS');
    }
    const slots = [...loaded]
      .sort((left, right) => left.startAt.getTime() - right.startAt.getTime() || left.id.localeCompare(right.id))
      .map((slot) => ({
        id: slot.id,
        resourceId: slot.resourceId,
        startAt: slot.startAt,
        endAt: slot.endAt,
        minutes: slot.minutes,
        status: slot.status,
        holdOrderId: slot.holdOrderId,
        locationId: slot.locationId,
        bookingRefId: slot.bookingRefId,
        priceFen: privateSlotPriceFen(coach.hourly_rate_fen, slot.minutes),
      }));
    const totalFen = lessonPriceFen(
      lessonType,
      coach.hourly_rate_fen,
      slots.map((slot) => slot.minutes),
    );
    const coachName = coach.display_name?.trim() || '教练';
    return {
      coach,
      slots,
      snapshot: {
        coachName,
        sportId: coach.sport_id,
        totalFen,
        lines: slots.map((slot, index) => ({
          slotId: slot.id,
          startAt: slot.startAt.toISOString(),
          endAt: slot.endAt.toISOString(),
          minutes: slot.minutes,
          priceFen: lessonType === 'trial' ? (index === 0 ? totalFen : 0) : slot.priceFen,
        })),
      },
    };
  }

  private async markCheckedIn(
    booking: BookingRow,
    claims: CheckInClaims | null,
    override: { reason: string; membershipId: string; actorId: string } | null,
  ): Promise<void> {
    const checkedInAt = new Date();
    const window = await this.slotWindow(booking.slot_ids);
    await withCoachingTransaction(this.pool, booking.tenant_id, async (client) => {
      const locked = await client.query<{ status: string }>(
        `SELECT status::text AS status FROM mod_coaching.lesson_booking WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [booking.id, booking.tenant_id],
      );
      const status = locked.rows[0]?.status;
      if (status === 'checked_in') return;
      if (status !== 'confirmed') throw new ApiException(400, 'CHECKIN_INVALID');
      if (!override && (!window || !withinLessonCheckInWindow(checkedInAt, window.start, window.end))) {
        throw new ApiException(409, 'CHECKIN_OUTSIDE_WINDOW');
      }
      if (claims) {
        const used = await client.query(
          `UPDATE mod_coaching.check_in_token
           SET used_at = $3
           WHERE booking_id = $1 AND version = $2 AND used_at IS NULL AND expires_at > $3`,
          [booking.id, claims.version, checkedInAt],
        );
        if ((used.rowCount ?? 0) === 0) throw new ApiException(400, 'CHECKIN_INVALID');
      }
      await client.query(
        `UPDATE mod_coaching.lesson_booking
         SET status = 'checked_in', checked_in_at = $2, check_in_override = $3, check_in_override_reason = $4
         WHERE id = $1 AND tenant_id = $5 AND status = 'confirmed'`,
        [booking.id, checkedInAt, Boolean(override), override?.reason ?? null, booking.tenant_id],
      );
      if (override) {
        await this.audit.append({
          actorType: 'user',
          actorId: override.actorId,
          action: 'coaching.check_in_override',
          targetType: 'lesson_booking',
          targetId: booking.id,
          metadata: { reason: override.reason, tenantId: booking.tenant_id, membershipId: override.membershipId },
          client,
        });
      }
      await this.events.publish(
        'lesson.checked_in',
        {
          lessonBookingId: booking.id,
          tenantId: booking.tenant_id,
          coachProfileId: booking.coach_profile_id,
          checkedInAt: checkedInAt.toISOString(),
        },
        client,
      );
    });
  }

  private async assertMember(buyerUserId: string, memberId: string | undefined): Promise<void> {
    if (!memberId) return;
    const rows = await this.pool.query<{ status: string; account_id: string | null; guardian_id: string }>(
      `SELECT m.status::text AS status, m.account_id, h.primary_guardian_account_id AS guardian_id
       FROM core_profiles.members AS m
       JOIN core_profiles.households AS h ON h.id = m.household_id
       WHERE m.id = $1`,
      [memberId],
    );
    const member = rows.rows[0];
    if (!member) throw new ApiException(400, 'VALIDATION_FAILED');
    if (member.status !== 'active') throw new ApiException(409, 'MEMBER_NOT_ACTIVE');
    if (member.account_id !== buyerUserId && member.guardian_id !== buyerUserId) throw new ApiException(403, 'FORBIDDEN');
  }

  private async presentBooking(booking: BookingRow): Promise<Record<string, unknown>> {
    const window = await this.slotWindow(booking.slot_ids);
    return {
      id: booking.id,
      tenantId: booking.tenant_id,
      coachProfileId: booking.coach_profile_id,
      buyerUserId: booking.buyer_user_id,
      memberId: booking.member_id,
      lessonType: booking.lesson_type,
      orderId: booking.order_id,
      slotIds: booking.slot_ids,
      status: booking.status,
      startAt: window?.start.toISOString() ?? null,
      endAt: window?.end.toISOString() ?? null,
      payMethod: booking.pay_method,
      channel: booking.channel,
      totalFen: booking.total_fen,
      cancelCutoffHours: booking.cancel_cutoff_hours,
      freeCancelUntil: window ? freeCancelUntil(window.start, booking.cancel_cutoff_hours).toISOString() : null,
      forfeitedAt: booking.forfeited_at?.toISOString() ?? null,
      waivedAt: booking.waived_at?.toISOString() ?? null,
      checkedInAt: booking.checked_in_at ? new Date(booking.checked_in_at).toISOString() : null,
      checkInOverride: booking.check_in_override,
      checkInOverrideReason: booking.check_in_override_reason,
    };
  }

  private reviewsEnabled(): boolean {
    return this.modules.some((mod) => mod.manifest.id === 'reviews');
  }

  private async tenantVerified(tenantId: string): Promise<boolean> {
    const rows = await this.pool.query<{ status: string }>(`SELECT status::text AS status FROM core_tenancy.merchant WHERE id = $1`, [tenantId]);
    return rows.rows[0]?.status === 'verified';
  }

  private async findCoachResource(tenantId: string, userId: string): Promise<string | null> {
    const rows = await this.pool.query<{ id: string }>(
      `SELECT id FROM mod_scheduling.resource
       WHERE tenant_id = $1 AND type = 'coach' AND external_ref->>'type' = 'user' AND external_ref->>'id' = $2
       ORDER BY created_at, id
       LIMIT 1`,
      [tenantId, userId],
    );
    return rows.rows[0]?.id ?? null;
  }

  private async loadCoach(id: string): Promise<CoachRow | null> {
    const rows = await this.pool.query<CoachRow>(`${COACH_SQL} WHERE p.id = $1`, [id]);
    const row = rows.rows[0];
    if (!row) return null;
    row.allowed_slot_multiples = asNumbers(row.allowed_slot_multiples);
    return row;
  }

  private async loadHold(refId: string): Promise<HoldRow | null> {
    if (!UUID_RE.test(refId)) return null;
    const rows = await this.pool.query<HoldRow>(
      `SELECT ${HOLD_ROW} FROM mod_coaching.lesson_hold WHERE id = $1 OR lesson_booking_id = $1 ORDER BY created_at LIMIT 1`,
      [refId],
    );
    return rows.rows[0] ?? null;
  }

  private async loadHoldByOrder(orderId: string): Promise<HoldRow | null> {
    const rows = await this.pool.query<HoldRow>(
      `SELECT ${HOLD_ROW} FROM mod_coaching.lesson_hold WHERE order_id = $1 ORDER BY created_at LIMIT 1`,
      [orderId],
    );
    return rows.rows[0] ?? null;
  }

  private async loadBooking(id: string): Promise<BookingRow | null> {
    if (!UUID_RE.test(id)) return null;
    const rows = await this.pool.query<BookingRow>(`SELECT ${LESSON_ROW} FROM mod_coaching.lesson_booking WHERE id = $1`, [id]);
    return rows.rows[0] ?? null;
  }

  private async presentById(id: string): Promise<Record<string, unknown>> {
    const booking = await this.loadBooking(id);
    if (!booking) throw new ApiException(404, 'NOT_FOUND');
    return this.presentBooking(booking);
  }

  private async quoteLesson(coachProfileId: string, lessonType: string, slotIds: string[]): Promise<LessonQuote> {
    if (!isLessonType(lessonType)) throw new ApiException(400, 'LESSON_TYPE_INVALID');
    if (new Set(slotIds).size !== slotIds.length) throw new ApiException(400, 'VALIDATION_FAILED');
    const quoted = await this.quote(coachProfileId, lessonType, slotIds, slotIds.length);
    return {
      tenantId: quoted.coach.tenant_id,
      locationId: quoted.slots[0]?.locationId as string,
      sportId: quoted.coach.sport_id,
      slotIds: quoted.slots.map((slot) => slot.id),
      slots: quoted.slots.map((slot) => ({ id: slot.id, status: slot.status, bookingRefId: slot.bookingRefId })),
      startAt: quoted.slots[0]?.startAt as Date,
      endAt: quoted.slots[quoted.slots.length - 1]?.endAt as Date,
      totalFen: quoted.snapshot.totalFen,
      quote: quoted,
      lessonType,
    };
  }

  private usage(): BookingUsageSource {
    return {
      refType: 'lesson_booking',
      countOnDay: async (input) => {
        const rows = await this.pool.query<{ n: number }>(
          `SELECT (
             SELECT count(*) FROM mod_coaching.lesson_booking AS b
             WHERE b.tenant_id = $1 AND b.location_id = $2 AND b.buyer_user_id = $3 AND b.channel = 'app'
               AND b.status IN ('confirmed', 'checked_in') AND b.id IS DISTINCT FROM $5::uuid
               AND (b.start_at AT TIME ZONE 'Asia/Shanghai')::date = $4::date
           )::int + (
             SELECT count(*) FROM mod_coaching.lesson_hold AS h
             WHERE h.tenant_id = $1 AND h.location_id = $2 AND h.buyer_user_id = $3 AND h.channel = 'app'
               AND h.status = 'attached' AND h.lesson_booking_id IS DISTINCT FROM $5::uuid
               AND ((h.slot_snapshot->'lines'->0->>'startAt')::timestamptz AT TIME ZONE 'Asia/Shanghai')::date = $4::date
               AND EXISTS (SELECT 1 FROM mod_scheduling.slot AS s WHERE s.hold_order_id = h.order_id AND s.status = 'held')
           )::int AS n`,
          [input.tenantId, input.locationId, input.userId, input.localDate, input.excludeId ?? null],
        );
        return rows.rows[0]?.n ?? 0;
      },
      attendedDays: async (since) => {
        const rows = await this.pool.query<{ location_id: string; local_date: string }>(
          `SELECT DISTINCT location_id, to_char(start_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS local_date
           FROM mod_coaching.lesson_booking
           WHERE status = 'checked_in' AND start_at >= $1 AND location_id IS NOT NULL`,
          [since],
        );
        return rows.rows.map((row) => ({ locationId: row.location_id, localDate: row.local_date }));
      },
      noShowCandidates: async (endedAfter, endedBefore, attended) => {
        const rows = await this.pool.query<{ tenant_id: string; location_id: string; buyer_user_id: string; id: string; end_at: Date }>(
          `SELECT b.tenant_id, b.location_id, b.buyer_user_id, b.id, b.end_at
           FROM mod_coaching.lesson_booking AS b
           WHERE b.channel = 'app' AND b.status = 'confirmed' AND b.buyer_user_id IS NOT NULL AND b.location_id IS NOT NULL
             AND b.waived_at IS NULL AND NOT b.refund_authorized AND b.end_at > $1 AND b.end_at <= $2
             AND b.created_at >= (SELECT started_at FROM mod_scheduling.no_show_epoch)
             AND NOT EXISTS (SELECT 1 FROM mod_scheduling.no_show AS n WHERE n.ref_type = 'lesson_booking' AND n.ref_id = b.id)
             AND (b.location_id, (b.start_at AT TIME ZONE 'Asia/Shanghai')::date) IN (SELECT * FROM unnest($3::uuid[], $4::date[]))
           ORDER BY b.end_at LIMIT 500`,
          [endedAfter, endedBefore, attended.map((day) => day.locationId), attended.map((day) => day.localDate)],
        );
        return rows.rows.map((row) => ({
          tenantId: row.tenant_id,
          locationId: row.location_id,
          userId: row.buyer_user_id,
          refType: 'lesson_booking' as const,
          refId: row.id,
          endAt: row.end_at,
        }));
      },
    };
  }

  /** How the shared booking engine reads and writes lesson bookings. */
  private readonly kind: BookingKind<LessonQuote> = {
    refType: 'lesson_booking',
    rlsRole: 'mod_coaching_rls',
    table: 'mod_coaching.lesson_booking',
    refundOrderLineType: 'lesson',
    payMethods: ['package', 'member_card'],
    deskRefundsOrder: false,
    deskCutoffApplies: false,
    staffCancelRoles: CANCEL_ROLES,
    sameLengthKeepsPrice: true,
    cancelReason: (staff, free) => (staff ? 'staff_cancelled' : free ? 'buyer_cancelled' : 'buyer_forfeit'),
    load: async (id) => {
      if (!UUID_RE.test(id)) return null;
      const rows = await this.pool.query<BookingRecord>(
        `SELECT ${BOOKING_COLUMNS}, member_id AS "memberId" FROM mod_coaching.lesson_booking WHERE id = $1`,
        [id],
      );
      const row = rows.rows[0];
      if (!row) return null;
      if (!row.startAt || !row.endAt) {
        const window = await this.slotWindow(row.slotIds);
        if (!window) return null;
        row.startAt = window.start;
        row.endAt = window.end;
      }
      return row;
    },
    quoteMove: async (booking, slotIds) => {
      const current = await this.loadBooking(booking.id);
      if (!current) throw new ApiException(404, 'NOT_FOUND');
      return this.quoteLesson(current.coach_profile_id, current.lesson_type, slotIds);
    },
    insert: async (client, quote, booking) => {
      await client.query(
        `INSERT INTO mod_coaching.lesson_booking
          (id, tenant_id, coach_profile_id, buyer_user_id, member_id, lesson_type, slot_ids, status, pay_method, channel,
           cancel_cutoff_hours, location_id, total_fen, start_at, end_at, idempotency_key, request_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7::uuid[], 'confirmed', $8, 'app', $9, $10, $11, $12, $13, $14, $15)`,
        [
          booking.id,
          quote.tenantId,
          quote.quote.coach.id,
          booking.userId,
          booking.memberId,
          quote.lessonType,
          quote.slotIds,
          booking.payMethod,
          booking.cancelCutoffHours,
          quote.locationId,
          quote.totalFen,
          quote.startAt,
          quote.endAt,
          booking.idempotencyKey,
          booking.requestHash,
        ],
      );
    },
    applyMove: async () => undefined,
    lineText: (quote) => ({
      subtitle: lessonSubtitle(quote.quote.snapshot.coachName, quote.startAt, quote.endAt),
      metadata: { slotIds: quote.slotIds },
    }),
    noteReason: async () => undefined,
    markCancelled: async (client, bookingId) => {
      await client.query(`UPDATE mod_coaching.lesson_booking SET status = 'cancelled' WHERE id = $1 AND status = 'confirmed'`, [bookingId]);
    },
    publishConfirmed: async (client, booking) => {
      const row = await client.query<{ coach_profile_id: string; lesson_type: LessonType }>(
        `SELECT coach_profile_id, lesson_type::text AS lesson_type FROM mod_coaching.lesson_booking WHERE id = $1`,
        [booking.id],
      );
      await this.events.publish(
        'lesson.booked',
        {
          lessonBookingId: booking.id,
          tenantId: booking.tenantId,
          coachProfileId: row.rows[0]?.coach_profile_id,
          buyerUserId: booking.buyerUserId,
          lessonType: row.rows[0]?.lesson_type,
          slotIds: booking.slotIds,
          orderId: null,
          payMethod: booking.payMethod,
          startAt: booking.startAt.toISOString(),
        },
        client,
      );
    },
    publishChanged: async (client, before, after, changedBy) => {
      const row = await client.query<{ coach_profile_id: string }>(
        `SELECT coach_profile_id FROM mod_coaching.lesson_booking WHERE id = $1`,
        [after.id],
      );
      await this.events.publish(
        'lesson.changed',
        {
          lessonBookingId: after.id,
          tenantId: after.tenantId,
          coachProfileId: row.rows[0]?.coach_profile_id,
          buyerUserId: after.buyerUserId,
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
        'lesson.cancelled',
        {
          lessonBookingId: booking.id,
          tenantId: booking.tenantId,
          reason: info.reason,
          buyerUserId: booking.buyerUserId,
          startAt: booking.startAt.toISOString(),
          payMethod: booking.payMethod,
          forfeited: info.forfeited,
        },
        client,
      );
    },
  };

  private async loadSlots(slotIds: string[]): Promise<LoadedSlot[]> {
    const rows = await this.pool.query<{
      id: string;
      resource_id: string;
      tenant_id: string;
      resource_type: string;
      slot_minutes: number;
      start_at: Date;
      end_at: Date;
      status: string;
      hold_order_id: string | null;
      location_id: string;
      booking_ref_id: string | null;
    }>(
      `SELECT s.id, s.resource_id, s.tenant_id, r.type::text AS resource_type, r.slot_minutes,
              s.start_at, s.end_at, s.status::text AS status, s.hold_order_id, r.location_id,
              s.booking_ref->>'id' AS booking_ref_id
       FROM mod_scheduling.slot AS s
       JOIN mod_scheduling.resource AS r ON r.id = s.resource_id
       WHERE s.id = ANY($1::uuid[])`,
      [slotIds],
    );
    return rows.rows.map((row) => ({
      id: row.id,
      resourceId: row.resource_id,
      tenantId: row.tenant_id,
      resourceType: row.resource_type,
      slotMinutes: row.slot_minutes,
      startAt: row.start_at,
      endAt: row.end_at,
      minutes: minutesBetween(row.start_at, row.end_at),
      status: row.status,
      holdOrderId: row.hold_order_id,
      locationId: row.location_id,
      bookingRefId: row.booking_ref_id,
    }));
  }

  private async loadSlotRefs(slotIds: string[]): Promise<{ id: string; status: string; bookingRef: unknown }[]> {
    const rows = await this.pool.query<{ id: string; status: string; booking_ref: unknown }>(
      `SELECT id, status::text AS status, booking_ref FROM mod_scheduling.slot WHERE id = ANY($1::uuid[])`,
      [slotIds],
    );
    return rows.rows.map((row) => ({ id: row.id, status: row.status, bookingRef: row.booking_ref }));
  }

  private async loadSlotTimes(slotIds: string[]): Promise<Map<string, { start: Date; end: Date }>> {
    const times = new Map<string, { start: Date; end: Date }>();
    if (slotIds.length === 0) return times;
    const rows = await this.pool.query<{ id: string; start_at: Date; end_at: Date }>(
      `SELECT id, start_at, end_at FROM mod_scheduling.slot WHERE id = ANY($1::uuid[])`,
      [slotIds],
    );
    for (const row of rows.rows) times.set(row.id, { start: row.start_at, end: row.end_at });
    return times;
  }

  private async slotWindow(slotIds: string[]): Promise<{ start: Date; end: Date } | null> {
    const times = await this.loadSlotTimes(slotIds);
    if (times.size !== slotIds.length || times.size === 0) return null;
    let start = Number.POSITIVE_INFINITY;
    let end = Number.NEGATIVE_INFINITY;
    for (const slot of times.values()) {
      start = Math.min(start, slot.start.getTime());
      end = Math.max(end, slot.end.getTime());
    }
    return { start: new Date(start), end: new Date(end) };
  }

  private async countHeld(slotIds: string[], orderId: string): Promise<number> {
    const rows = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mod_scheduling.slot
       WHERE id = ANY($1::uuid[]) AND status = 'held' AND hold_order_id = $2`,
      [slotIds, orderId],
    );
    return rows.rows[0]?.n ?? 0;
  }

  private async bindOrder(hold: HoldRow, orderId: string): Promise<void> {
    await withCoachingTransaction(this.pool, hold.tenant_id, async (client) => {
      const updated = await client.query(
        `UPDATE mod_coaching.lesson_hold SET order_id = $2, status = 'attached'
         WHERE id = $1 AND tenant_id = $3 AND status IN ('open', 'attached') AND (order_id IS NULL OR order_id = $2)`,
        [hold.id, orderId, hold.tenant_id],
      );
      if ((updated.rowCount ?? 0) === 0) throw new Error('hold is already attached');
    });
  }

  private async clearOrder(hold: HoldRow): Promise<void> {
    await withCoachingTransaction(this.pool, hold.tenant_id, async (client) => {
      await client.query(
        `UPDATE mod_coaching.lesson_hold SET order_id = NULL, status = 'open'
         WHERE id = $1 AND tenant_id = $2 AND status = 'attached'`,
        [hold.id, hold.tenant_id],
      );
    });
  }

  private async markReleased(hold: HoldRow): Promise<void> {
    await withCoachingTransaction(this.pool, hold.tenant_id, async (client) => {
      await client.query(
        `UPDATE mod_coaching.lesson_hold SET status = 'released'
         WHERE id = $1 AND tenant_id = $2 AND status IN ('open', 'attached')`,
        [hold.id, hold.tenant_id],
      );
    });
  }

  private async requireStaff(userId: string, tenantHeader: string | undefined): Promise<TenantContext> {
    const header = tenantHeader?.trim() ?? '';
    if (!UUID_RE.test(header)) throw new ApiException(400, 'INVALID_TENANT_HEADER');
    const actor = await this.tenancy.resolveMembership(userId, header);
    if (!actor) throw new ApiException(403, 'NOT_TENANT_MEMBER');
    return actor;
  }
}

function presentCoach(coach: CoachRow, includeRating: boolean, scope: 'public' | 'staff'): Record<string, unknown> {
  const sport = coach.sport_name_zh
    ? { id: coach.sport_id, nameZh: coach.sport_name_zh, nameEn: coach.sport_name_en }
    : { id: coach.sport_id, nameZh: null, nameEn: null };
  const body: Record<string, unknown> = {
    id: coach.id,
    displayName: coach.display_name,
    sportId: coach.sport_id,
    sport,
    credential: coach.credential,
    yearsExperience: coach.years_experience,
    hourlyRateFen: coach.hourly_rate_fen,
    districtLabel: coach.district_label,
    bio: coach.bio,
    allowedSlotMultiples: asNumbers(coach.allowed_slot_multiples),
    weapons: coach.weapons,
  };
  if (scope === 'staff') {
    body.tenantId = coach.tenant_id;
    body.staffMembershipId = coach.staff_membership_id;
    body.resourceId = coach.resource_id;
    body.status = coach.status;
  }
  const rating = coach.rating_display === null ? null : Number(coach.rating_display);
  return withRating(body, includeRating, Number.isFinite(rating) ? rating : null);
}

function presentScheduleBooking(booking: BookingRow, times: Map<string, { start: Date; end: Date }>): Record<string, unknown> {
  const window = windowOf(booking.slot_ids, times);
  return {
    id: booking.id,
    lessonType: booking.lesson_type,
    status: booking.status,
    buyerUserId: booking.buyer_user_id,
    memberId: booking.member_id,
    orderId: booking.order_id,
    payMethod: booking.pay_method,
    slotIds: booking.slot_ids,
    startAt: window?.start.toISOString() ?? null,
    endAt: window?.end.toISOString() ?? null,
  };
}

function bookingOverlaps(booking: BookingRow, times: Map<string, { start: Date; end: Date }>, range: { start: Date; end: Date }): boolean {
  return booking.slot_ids.some((id) => {
    const slot = times.get(id);
    return Boolean(slot && slot.start < range.end && slot.end > range.start);
  });
}

function windowOf(slotIds: string[], times: Map<string, { start: Date; end: Date }>): { start: Date; end: Date } | null {
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  let found = false;
  for (const id of slotIds) {
    const slot = times.get(id);
    if (!slot) continue;
    found = true;
    start = Math.min(start, slot.start.getTime());
    end = Math.max(end, slot.end.getTime());
  }
  return found ? { start: new Date(start), end: new Date(end) } : null;
}

function slotsBookedFor(
  slots: readonly { id: string; status: string; bookingRef: unknown }[],
  slotIds: readonly string[],
  lessonBookingId: string,
): boolean {
  if (slots.length !== slotIds.length) return false;
  return slots.every((slot) => slot.status === 'booked' && bookingRefMatches(slot.bookingRef, lessonBookingId));
}

function bookingRefMatches(value: unknown, lessonBookingId: string): boolean {
  if (!value || typeof value !== 'object') return false;
  const ref = value as { type?: unknown; id?: unknown };
  return ref.type === 'lesson_booking' && ref.id === lessonBookingId;
}

function assertWeapons(sportId: string, weapons: readonly string[]): void {
  if (weapons.length > 0 && sportId !== 'fencing') throw new ApiException(400, 'VALIDATION_FAILED');
}

function normalizeMultiples(values: number[] | undefined): number[] {
  const source = values ?? [1, 2];
  const unique = [...new Set(source)].sort((left, right) => left - right);
  if (unique.length !== source.length || unique.some((value) => !Number.isInteger(value) || value < 1 || value > 12)) {
    throw new ApiException(400, 'VALIDATION_FAILED');
  }
  return unique;
}

function asNumbers(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => Number(item));
}

function readRange(from: string | undefined, to: string | undefined): { start: Date; end: Date } {
  const problem = dateRangeError(from ?? '', to ?? '');
  if (problem === 'VALIDATION_FAILED') throw new ApiException(400, 'VALIDATION_FAILED');
  if (problem === 'INVALID_DATE_RANGE') throw new ApiException(400, 'INVALID_DATE_RANGE');
  return {
    start: new Date(`${from}T00:00:00+08:00`),
    end: new Date(`${addOne(to ?? '')}T00:00:00+08:00`),
  };
}

function addOne(date: string): string {
  const utc = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000);
  return utc.toISOString().slice(0, 10);
}

function minutesBetween(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 60_000);
}

function expired(createdAt: Date): boolean {
  return Date.now() > new Date(createdAt).getTime() + HOLD_TTL_SECONDS * 1000;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';
}
