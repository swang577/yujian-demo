import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { tenantVerifiedSchema } from '../../contracts/events/platform';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { bullConnection } from '../../core/kernel/redis';
import { shanghaiDay } from '../../core/kernel/security/hash';
import { ageYears } from '../../core/profiles/age';
import { dateOnly } from '../../core/profiles/profiles.format';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { BookingRulesService } from '../scheduling/booking-rules.service';
import { pageOf, parseListQuery, type ListQuery } from '../scheduling/booking-list';
import { addCalendarDays, shanghaiLocalToUtc } from '../scheduling/scheduling.policy';
import type { CreateTemplateInput, PatchTemplateInput } from './classes.dto';
import {
  CLASS_TIMEZONE,
  TOKEN_TTL_MS,
  classRangeError,
  composeSchedule,
  effectiveFromAllowed,
  expandSchedule,
  horizonEnd,
  parseStoredRule,
  withinClassCheckInWindow,
} from './classes.policy';
import { classNoticeSource } from './classes.notices';
import { checkInUrl, signCheckInToken, tokenVersion, verifyCheckInToken, type CheckInClaims } from './classes.token';
import { withClassesTransaction } from './classes.tx';
import { keepScheduled } from '../../core/kernel/jobs/keep-scheduled';

const QUEUE = 'classes-jobs';
const STAFF_ROLES = new Set(['owner', 'manager', 'front_desk', 'coach']);
const OVERRIDE_ROLES = new Set(['owner', 'manager', 'front_desk']);
const TEMPLATE_ROLES = new Set(['owner', 'manager']);
const LEAVE_ROLES = new Set(['owner', 'manager', 'front_desk']);
const WEAPONS = new Set(['foil', 'epee', 'sabre']);

const TEMPLATE_SQL = `SELECT id, tenant_id, name, sport_id, coach_profile_id, location_id, capacity, level_label,
  description, rrule, timezone, status::text AS status, created_at, weapon
  FROM mod_classes.class_template`;

interface TemplateRow {
  id: string;
  tenant_id: string;
  name: string;
  sport_id: string;
  coach_profile_id: string;
  location_id: string;
  capacity: number;
  level_label: string;
  description: string;
  rrule: string | null;
  timezone: string;
  status: string;
  created_at: Date;
  weapon: string | null;
}

interface SessionRow {
  id: string;
  tenant_id: string;
  template_id: string;
  starts_at: Date;
  ends_at: Date;
  capacity: number;
  enrolled_count: number;
  status: string;
  coach_user_id: string | null;
  weapon?: string | null;
}

interface EnrollmentRow {
  id: string;
  tenant_id: string;
  session_id: string;
  member_id: string;
  guardian_user_id: string | null;
  mode: string;
  term_enrollment_id: string | null;
  status: string;
  created_at: Date;
  leave_at?: Date | null;
}

interface MemberGate {
  id: string;
  status: string;
  accountId: string | null;
  householdGuardianId: string;
  consentGuardianId: string | null;
  age: number;
}

interface MyEnrollmentRow {
  id: string;
  tenant_id: string;
  session_id: string;
  template_id: string;
  member_id: string;
  member_name: string;
  class_name: string;
  sport_id: string;
  location_id: string;
  location_name: string | null;
  starts_at: Date;
  ends_at: Date;
  session_status: string;
  status: string;
  mode: string;
  checked_in_at: Date | null;
  leave_at: Date | null;
  makeup_for_enrollment_id: string | null;
  made_id: string | null;
  made_session_id: string | null;
  made_starts_at: Date | null;
}

function presentMyEnrollment(row: MyEnrollmentRow): Record<string, unknown> {
  return {
    enrollmentId: row.id,
    tenantId: row.tenant_id,
    sessionId: row.session_id,
    templateId: row.template_id,
    memberId: row.member_id,
    memberName: row.member_name,
    className: row.class_name,
    sportId: row.sport_id,
    locationId: row.location_id,
    locationName: row.location_name,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    sessionStatus: row.session_status,
    status: row.status,
    mode: row.mode,
    checkedInAt: row.checked_in_at?.toISOString() ?? null,
    leaveAt: row.leave_at?.toISOString() ?? null,
    makeup: row.leave_at
      ? {
          status: row.made_id ? 'arranged' : 'available',
          enrollmentId: row.made_id,
          sessionId: row.made_session_id,
          startsAt: row.made_starts_at?.toISOString() ?? null,
        }
      : null,
    makeupForEnrollmentId: row.makeup_for_enrollment_id,
  };
}

@Injectable()
export class ClassesService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ClassesService.name);
  private readonly connection: ConnectionOptions;
  private queue: Queue | undefined;
  private worker: Worker | undefined;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(BookingRulesService) private readonly bookingRules: BookingRulesService,
  ) {
    this.connection = bullConnection(env.REDIS_URL);
  }

  onModuleInit(): void {
    this.extensions.registerBookingNotices(classNoticeSource(this.pool));
    this.extensions.registerClubRoster({
      // Everyone with a live enrolment in one of this club's sessions; row level security keeps it to the club.
      students: (tenantId) =>
        withClassesTransaction(this.pool, tenantId, async (client) => {
          const rows = await client.query<{ memberId: string }>(
            `SELECT DISTINCT member_id AS "memberId" FROM mod_classes.enrollment WHERE tenant_id = $1 AND status = 'enrolled'`,
            [tenantId],
          );
          return rows.rows;
        }),
    });
    this.extensions.registerDeskCheckIn({
      targetType: 'class_session',
      checkIn: (actor, targetId, memberId) => {
        if (!memberId) throw new ApiException(400, 'VALIDATION_FAILED');
        return this.staffCheckIn(actor, targetId, memberId);
      },
    });
    this.events.subscribe({
      id: 'classes.tenant-verified',
      moduleId: 'classes',
      event: 'tenant.verified',
      handle: async (payload) => {
        tenantVerifiedSchema.parse(payload);
      },
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.env.APP_ENV === 'test') return;
    this.queue = new Queue(QUEUE, { connection: this.connection });
    this.queue.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    await keepScheduled(this.queue, 'classes-expand-horizon', { pattern: '0 18 * * *' }, { name: 'expand', data: {} });
    await keepScheduled(this.queue, 'classes-emit-missed', { pattern: '*/1 * * * *' }, { name: 'missed', data: {} });
    this.worker = new Worker(
      QUEUE,
      async (job) => {
        if (job.name === 'expand') await this.expandHorizon();
        else if (job.name === 'missed') await this.emitMissed();
      },
      { connection: this.connection },
    );
    this.worker.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    this.worker.on('failed', (job) => {
      this.logger.error(job?.id ?? 'classes');
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }

  async listTemplates(tenantId: string, weapon?: string): Promise<{ templates: Record<string, unknown>[] }> {
    assertWeaponFilter(weapon);
    if (!z.uuid().safeParse(tenantId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    if (!(await this.tenantVerified(tenantId))) throw new ApiException(404, 'TENANT_NOT_FOUND');
    const rows = await this.pool.query<TemplateRow>(
      `${TEMPLATE_SQL} WHERE tenant_id = $1 AND status = 'active' AND ($2::text IS NULL OR weapon = $2) ORDER BY name, id`,
      [tenantId, weapon ?? null],
    );
    return { templates: rows.rows.map((row) => presentTemplate(row)) };
  }

  async listSessions(tenantId: string, from?: string, to?: string, weapon?: string): Promise<{ sessions: Record<string, unknown>[] }> {
    assertWeaponFilter(weapon);
    if (!z.uuid().safeParse(tenantId).success || !from || !to) throw new ApiException(400, 'VALIDATION_FAILED');
    const rangeError = classRangeError(from, to);
    if (rangeError) throw new ApiException(400, rangeError);
    if (!(await this.tenantVerified(tenantId))) throw new ApiException(404, 'TENANT_NOT_FOUND');
    const start = shanghaiLocalToUtc(from, '00:00:00');
    const end = shanghaiLocalToUtc(addCalendarDays(to, 1), '00:00:00');
    const rows = await this.pool.query<SessionRow>(
      `${SESSION_SQL} WHERE s.tenant_id = $1 AND s.starts_at >= $2 AND s.starts_at < $3
         AND ($4::text IS NULL OR t.weapon = $4) ORDER BY s.starts_at, s.id`,
      [tenantId, start, end, weapon ?? null],
    );
    return { sessions: rows.rows.map((row) => presentSession(row)) };
  }

  async createTemplate(actor: TenantContext, input: CreateTemplateInput): Promise<Record<string, unknown>> {
    this.assertTemplateEditor(actor);
    await this.assertRefs(actor.tenantId, input);
    assertTemplateWeapon(input.sportId, input.weapon);
    const now = new Date();
    const stored = this.optionalRule(input, now);
    const id = randomUUID();
    const sessionCount = await withClassesTransaction(this.pool, actor.tenantId, async (client) => {
      await client.query(
        `INSERT INTO mod_classes.class_template
          (id, tenant_id, name, sport_id, coach_profile_id, location_id, capacity, level_label, description, rrule, timezone, status, weapon)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'active', $12)`,
        [
          id,
          actor.tenantId,
          input.name,
          input.sportId,
          input.coachProfileId,
          input.locationId,
          input.capacity,
          input.levelLabel,
          input.description ?? '',
          stored,
          CLASS_TIMEZONE,
          input.weapon ?? null,
        ],
      );
      const created = await this.loadTemplate(id, client);
      if (!created) throw new ApiException(500, 'INTERNAL_ERROR');
      const count = stored ? await this.syncSchedule(client, created, now) : 0;
      await this.audit.append({
        actorType: 'user',
        actorId: actor.userId,
        action: 'classes.template_changed',
        targetType: 'class_template',
        targetId: id,
        metadata: { tenantId: actor.tenantId, fields: Object.keys(input), rrule: input.rrule ?? null },
        client,
      });
      return count;
    });
    const template = await this.loadTemplate(id);
    if (!template) throw new ApiException(500, 'INTERNAL_ERROR');
    return { ...presentTemplate(template), sessionCount };
  }

  async patchTemplate(actor: TenantContext, templateId: string, input: PatchTemplateInput): Promise<Record<string, unknown>> {
    this.assertTemplateEditor(actor);
    const current = await this.loadTemplate(templateId);
    if (!current || current.tenant_id !== actor.tenantId) throw new ApiException(404, 'NOT_FOUND');
    await this.assertRefs(actor.tenantId, {
      sportId: input.sportId ?? current.sport_id,
      coachProfileId: input.coachProfileId ?? current.coach_profile_id,
      locationId: input.locationId ?? current.location_id,
    });
    assertTemplateWeapon(input.sportId ?? current.sport_id, input.weapon === undefined ? current.weapon : input.weapon);
    const now = new Date();
    const stored = input.rrule === undefined ? undefined : this.optionalRule(input, now);
    await withClassesTransaction(this.pool, actor.tenantId, async (client) => {
      const values: unknown[] = [templateId, actor.tenantId];
      const sets: string[] = [];
      const assign = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      if (input.name !== undefined) assign('name', input.name);
      if (input.sportId !== undefined) assign('sport_id', input.sportId);
      if (input.coachProfileId !== undefined) assign('coach_profile_id', input.coachProfileId);
      if (input.locationId !== undefined) assign('location_id', input.locationId);
      if (input.capacity !== undefined) assign('capacity', input.capacity);
      if (input.levelLabel !== undefined) assign('level_label', input.levelLabel);
      if (input.description !== undefined) assign('description', input.description);
      if (input.status !== undefined) assign('status', input.status);
      if (input.weapon !== undefined) assign('weapon', input.weapon);
      if (stored !== undefined) assign('rrule', stored);
      if (sets.length === 0) throw new ApiException(400, 'VALIDATION_FAILED');
      await client.query(`UPDATE mod_classes.class_template SET ${sets.join(', ')} WHERE id = $1 AND tenant_id = $2`, values);
      if (input.locationId !== undefined && input.locationId !== current.location_id) {
        const affected = await client.query<{ session_id: string; enrollment_ids: string[] }>(
          `SELECT s.id AS session_id, array_agg(e.id) AS enrollment_ids
           FROM mod_classes.class_session AS s
           JOIN mod_classes.enrollment AS e ON e.session_id = s.id AND e.status = 'enrolled'
           WHERE s.template_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2
           GROUP BY s.id ORDER BY s.starts_at`,
          [templateId, now],
        );
        const changeId = randomUUID();
        for (const row of affected.rows) {
          await this.publishSessionEvent(client, 'class.session_changed', row.session_id, actor.tenantId, changeId, row.enrollment_ids);
        }
      }
      if (stored !== undefined) {
        const fresh = await this.loadTemplate(templateId, client);
        if (!fresh) throw new ApiException(404, 'NOT_FOUND');
        await this.syncSchedule(client, fresh, now);
      }
      await this.audit.append({
        actorType: 'user',
        actorId: actor.userId,
        action: 'classes.template_changed',
        targetType: 'class_template',
        targetId: templateId,
        metadata: { tenantId: actor.tenantId, fields: Object.keys(input), rrule: input.rrule ?? null },
        client,
      });
    });
    const template = await this.loadTemplate(templateId);
    if (!template) throw new ApiException(404, 'NOT_FOUND');
    return presentTemplate(template);
  }

  /** Booked places, leaves and places lost to a cancelled session. Scoped like enrolment: own account or guardian. */
  async listMyEnrollments(
    userId: string,
    query: ListQuery & { memberId?: string },
  ): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
    await this.limits.hit(`classes:mine:${userId}`, 60, 60_000, 'RATE_LIMITED');
    const { upcoming, limit, cursor } = parseListQuery(query);
    const memberId = query.memberId || null;
    if (memberId && !z.uuid().safeParse(memberId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await this.pool.query<MyEnrollmentRow>(
      `SELECT e.id, e.tenant_id, e.session_id, s.template_id, e.member_id, m.display_name AS member_name,
              t.name AS class_name, t.sport_id, t.location_id, loc.name AS location_name, s.starts_at, s.ends_at,
              s.status::text AS session_status, e.status::text AS status, e.mode::text AS mode, a.checked_in_at,
              e.leave_at, e.makeup_for_enrollment_id, made.id AS made_id, made.session_id AS made_session_id,
              made_s.starts_at AS made_starts_at
       FROM mod_classes.enrollment AS e
       JOIN mod_classes.class_session AS s ON s.id = e.session_id
       JOIN mod_classes.class_template AS t ON t.id = s.template_id
       JOIN core_profiles.members AS m ON m.id = e.member_id
       LEFT JOIN core_tenancy.location AS loc ON loc.id = t.location_id
       LEFT JOIN mod_classes.attendance AS a ON a.session_id = e.session_id AND a.member_id = e.member_id
       LEFT JOIN mod_classes.enrollment AS made ON made.makeup_for_enrollment_id = e.id AND made.status = 'enrolled'
       LEFT JOIN mod_classes.class_session AS made_s ON made_s.id = made.session_id
       WHERE e.member_id IN (
           SELECT mine.id FROM core_profiles.members AS mine
           JOIN core_profiles.households AS h ON h.id = mine.household_id
           LEFT JOIN core_consent.guardian_child_consents AS c ON c.child_member_id = mine.id
           WHERE mine.account_id = $1 OR h.primary_guardian_account_id = $1 OR c.guardian_user_id = $1)
         AND ($2::uuid IS NULL OR e.member_id = $2)
         AND (e.status = 'enrolled' OR e.leave_at IS NOT NULL OR s.status = 'cancelled')
         AND (s.ends_at > now()) = $3
         AND ($4::timestamptz IS NULL OR (s.starts_at, e.id) ${upcoming ? '>' : '<'} ($4::timestamptz, $5::uuid))
       ORDER BY s.starts_at ${upcoming ? 'ASC' : 'DESC'}, e.id ${upcoming ? 'ASC' : 'DESC'}
       LIMIT $6`,
      [userId, memberId, upcoming, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
    );
    const { page, nextCursor } = pageOf(rows.rows, limit, (row) => row.starts_at);
    return { items: page.map(presentMyEnrollment), nextCursor };
  }

  async enroll(userId: string, sessionId: string, memberId: string): Promise<Record<string, unknown>> {
    const session = await this.loadSession(sessionId);
    if (!session) throw new ApiException(404, 'NOT_FOUND');
    const member = await this.requireMember(memberId, userId);
    await this.bookingRules.assertNotSuspended(session.tenant_id, userId);
    return withClassesTransaction(this.pool, session.tenant_id, async (client) => {
      const locked = await this.lockSession(client, session.id, session.tenant_id);
      const enrollment = await this.enrollLocked(client, locked, member, userId, 'single_session', null);
      return presentEnrollment(enrollment);
    });
  }

  async enrollTerm(
    userId: string,
    templateId: string,
    input: { memberId: string; anchorSessionId: string },
  ): Promise<{ termEnrollmentId: string | null; enrollments: Record<string, unknown>[] }> {
    const template = await this.loadTemplate(templateId);
    if (!template || template.status !== 'active') throw new ApiException(404, 'NOT_FOUND');
    const member = await this.requireMember(input.memberId, userId);
    const anchor = await this.loadSession(input.anchorSessionId);
    if (!anchor || anchor.template_id !== template.id || anchor.tenant_id !== template.tenant_id || anchor.status !== 'scheduled') {
      throw new ApiException(404, 'NOT_FOUND');
    }
    await this.bookingRules.assertNotSuspended(template.tenant_id, userId);
    const end = horizonEnd(new Date());
    if (anchor.starts_at.getTime() >= end.getTime()) throw new ApiException(400, 'VALIDATION_FAILED');
    return withClassesTransaction(this.pool, template.tenant_id, async (client) => {
      const locked = await client.query<SessionRow>(
        `SELECT id, tenant_id, template_id, starts_at, ends_at, capacity, enrolled_count, status::text AS status, NULL::uuid AS coach_user_id
         FROM mod_classes.class_session
         WHERE template_id = $1 AND tenant_id = $2 AND status = 'scheduled' AND starts_at >= $3 AND starts_at < $4
         ORDER BY starts_at, id
         FOR UPDATE`,
        [template.id, template.tenant_id, anchor.starts_at, end],
      );
      if (locked.rows.length === 0) throw new ApiException(404, 'NOT_FOUND');
      const termEnrollmentId = randomUUID();
      const enrollments: EnrollmentRow[] = [];
      const onLeave = await client.query<{ session_id: string }>(
        `SELECT session_id FROM mod_classes.enrollment WHERE member_id = $1 AND status = 'cancelled' AND leave_at IS NOT NULL`,
        [member.id],
      );
      const skipped = new Set(onLeave.rows.map((row) => row.session_id));
      for (const session of locked.rows) {
        // A term purchase does not undo a leave the venue recorded.
        if (skipped.has(session.id)) continue;
        enrollments.push(await this.enrollLocked(client, session, member, userId, 'term', termEnrollmentId));
      }
      const shared = enrollments[0]?.term_enrollment_id ?? termEnrollmentId;
      return {
        termEnrollmentId: enrollments.every((row) => row.term_enrollment_id === shared) ? shared : termEnrollmentId,
        enrollments: enrollments.map((row) => presentEnrollment(row)),
      };
    });
  }

  async roster(actor: TenantContext, sessionId: string): Promise<Record<string, unknown>> {
    const session = await this.assertStaff(actor, sessionId, 'roster');
    const rows = await this.pool.query<{
      enrollment_id: string;
      member_id: string;
      status: string;
      display_name: string;
      checked_in_at: Date | null;
    }>(
      `SELECT e.id AS enrollment_id, e.member_id, e.status::text AS status, m.display_name, a.checked_in_at
       FROM mod_classes.enrollment AS e
       JOIN core_profiles.members AS m ON m.id = e.member_id
       LEFT JOIN mod_classes.attendance AS a ON a.session_id = e.session_id AND a.member_id = e.member_id
       WHERE e.session_id = $1 AND e.tenant_id = $2 AND e.status = 'enrolled'
       ORDER BY m.display_name, e.member_id`,
      [session.id, session.tenant_id],
    );
    const leaves = await this.pool.query<{
      enrollment_id: string;
      member_id: string;
      display_name: string;
      leave_at: Date;
      leave_reason: string;
      makeup_session_id: string | null;
    }>(
      `SELECT e.id AS enrollment_id, e.member_id, m.display_name, e.leave_at, e.leave_reason, made.session_id AS makeup_session_id
       FROM mod_classes.enrollment AS e
       JOIN core_profiles.members AS m ON m.id = e.member_id
       LEFT JOIN mod_classes.enrollment AS made ON made.makeup_for_enrollment_id = e.id AND made.status = 'enrolled'
       WHERE e.session_id = $1 AND e.tenant_id = $2 AND e.status = 'cancelled' AND e.leave_at IS NOT NULL
       ORDER BY m.display_name, e.member_id`,
      [session.id, session.tenant_id],
    );
    return {
      leaves: leaves.rows.map((row) => ({
        enrollmentId: row.enrollment_id,
        memberId: row.member_id,
        name: row.display_name,
        reason: row.leave_reason,
        leaveAt: row.leave_at.toISOString(),
        makeupSessionId: row.makeup_session_id,
      })),
      sessionId: session.id,
      capacity: session.capacity,
      enrolledCount: session.enrolled_count,
      members: rows.rows.map((row) => ({
        enrollmentId: row.enrollment_id,
        memberId: row.member_id,
        name: row.display_name,
        status: row.status,
        checkedInAt: row.checked_in_at ? new Date(row.checked_in_at).toISOString() : null,
      })),
    };
  }

  /** Staff excuse a member from one session: the seat is freed and no package session is taken. */
  async recordLeave(actor: TenantContext, sessionId: string, memberId: string, reason: string): Promise<Record<string, unknown>> {
    if (!LEAVE_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    const session = await this.loadSession(sessionId);
    if (!session || session.tenant_id !== actor.tenantId) throw new ApiException(404, 'NOT_FOUND');
    return withClassesTransaction(this.pool, session.tenant_id, async (client) => {
      await this.lockSession(client, session.id, session.tenant_id);
      const found = await client.query<{ id: string; status: string; leave_at: Date | null; makeup_for_enrollment_id: string | null }>(
        `SELECT id, status::text AS status, leave_at, makeup_for_enrollment_id
         FROM mod_classes.enrollment WHERE session_id = $1 AND member_id = $2 FOR UPDATE`,
        [session.id, memberId],
      );
      const row = found.rows[0];
      if (row?.status === 'cancelled' && row.leave_at) return { enrollmentId: row.id, sessionId: session.id, memberId, leave: true };
      if (!row || row.status !== 'enrolled') throw new ApiException(409, 'NOT_ENROLLED');
      const attended = await client.query(`SELECT 1 FROM mod_classes.attendance WHERE session_id = $1 AND member_id = $2`, [
        session.id,
        memberId,
      ]);
      if ((attended.rowCount ?? 0) > 0) throw new ApiException(409, 'ALREADY_CHECKED_IN');
      // Leave from a make-up only cancels it, so the original leave can be made up again.
      const leave = row.makeup_for_enrollment_id === null;
      await client.query(
        `UPDATE mod_classes.enrollment
         SET status = 'cancelled', leave_at = CASE WHEN $2 THEN now() END, leave_reason = $3, leave_by_membership_id = $4
         WHERE id = $1`,
        [row.id, leave, reason, actor.membershipId],
      );
      await client.query(`UPDATE mod_classes.class_session SET enrolled_count = GREATEST(enrolled_count - 1, 0) WHERE id = $1`, [
        session.id,
      ]);
      await this.audit.append({
        actorType: 'user',
        actorId: actor.userId,
        action: leave ? 'classes.leave_recorded' : 'classes.makeup_cancelled',
        targetType: 'class_session',
        targetId: session.id,
        metadata: { tenantId: session.tenant_id, membershipId: actor.membershipId, memberId, reason },
        client,
      });
      if (leave) {
        await this.events.publish(
          'class.leave_recorded',
          { enrollmentId: row.id, sessionId: session.id, memberId, tenantId: session.tenant_id, occurredAt: new Date().toISOString() },
          client,
        );
      } else {
        await this.events.publish(
          'class.makeup_cancelled',
          { enrollmentId: row.id, sessionId: session.id, memberId, tenantId: session.tenant_id, occurredAt: new Date().toISOString() },
          client,
        );
      }
      return { enrollmentId: row.id, sessionId: session.id, memberId, leave };
    });
  }

  /** One make-up per leave, in any scheduled class of the same sport. */
  async arrangeMakeup(actor: TenantContext, leaveEnrollmentId: string, sessionId: string): Promise<Record<string, unknown>> {
    if (!LEAVE_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    const session = await this.loadSession(sessionId);
    if (!session || session.tenant_id !== actor.tenantId) throw new ApiException(404, 'NOT_FOUND');
    if (session.ends_at.getTime() <= Date.now()) throw new ApiException(409, 'CONFLICT');
    return withClassesTransaction(this.pool, session.tenant_id, async (client) => {
      const locked = await this.lockSession(client, session.id, session.tenant_id);
      const leave = await client.query<{ member_id: string; guardian_user_id: string | null; session_id: string; sport_id: string }>(
        `SELECT e.member_id, e.guardian_user_id, e.session_id, t.sport_id
         FROM mod_classes.enrollment AS e
         JOIN mod_classes.class_session AS s ON s.id = e.session_id
         JOIN mod_classes.class_template AS t ON t.id = s.template_id
         WHERE e.id = $1 AND e.tenant_id = $2 AND e.status = 'cancelled' AND e.leave_at IS NOT NULL
         FOR UPDATE OF e`,
        [leaveEnrollmentId, session.tenant_id],
      );
      const missed = leave.rows[0];
      if (!missed) throw new ApiException(404, 'NOT_FOUND');
      const sport = await client.query<{ sport_id: string }>(`SELECT sport_id FROM mod_classes.class_template WHERE id = $1`, [
        locked.template_id,
      ]);
      if (sport.rows[0]?.sport_id !== missed.sport_id || missed.session_id === session.id) {
        throw new ApiException(400, 'VALIDATION_FAILED');
      }
      const arranged = await client.query<{ id: string; session_id: string }>(
        `SELECT id, session_id FROM mod_classes.enrollment WHERE makeup_for_enrollment_id = $1 AND status = 'enrolled'`,
        [leaveEnrollmentId],
      );
      const existingMakeup = arranged.rows[0];
      if (existingMakeup) {
        if (existingMakeup.session_id !== session.id) throw new ApiException(409, 'MAKEUP_ALREADY_ARRANGED');
        return { enrollmentId: existingMakeup.id, sessionId: session.id, memberId: missed.member_id };
      }
      const current = await client.query<{ id: string; status: string; leave_at: Date | null }>(
        `SELECT id, status::text AS status, leave_at FROM mod_classes.enrollment WHERE session_id = $1 AND member_id = $2`,
        [session.id, missed.member_id],
      );
      const row = current.rows[0];
      if (row?.status === 'enrolled') throw new ApiException(409, 'ALREADY_ENROLLED');
      if (row?.leave_at) throw new ApiException(409, 'ENROLLMENT_ON_LEAVE');
      const bumped = await client.query(
        `UPDATE mod_classes.class_session SET enrolled_count = enrolled_count + 1 WHERE id = $1 AND enrolled_count < capacity`,
        [session.id],
      );
      if ((bumped.rowCount ?? 0) === 0) throw new ApiException(409, 'SESSION_FULL');
      const enrollmentId = row?.id ?? randomUUID();
      if (row) {
        await client.query(
          `UPDATE mod_classes.enrollment
           SET status = 'enrolled', mode = 'single_session', term_enrollment_id = NULL, makeup_for_enrollment_id = $2
           WHERE id = $1`,
          [row.id, leaveEnrollmentId],
        );
      } else {
        await client.query(
          `INSERT INTO mod_classes.enrollment
            (id, tenant_id, session_id, member_id, guardian_user_id, mode, status, makeup_for_enrollment_id)
           VALUES ($1, $2, $3, $4, $5, 'single_session', 'enrolled', $6)`,
          [enrollmentId, session.tenant_id, session.id, missed.member_id, missed.guardian_user_id, leaveEnrollmentId],
        );
      }
      await this.audit.append({
        actorType: 'user',
        actorId: actor.userId,
        action: 'classes.makeup_enrolled',
        targetType: 'class_session',
        targetId: session.id,
        metadata: { tenantId: session.tenant_id, membershipId: actor.membershipId, memberId: missed.member_id, leaveEnrollmentId },
        client,
      });
      await this.events.publish(
        'class.makeup_enrolled',
        {
          enrollmentId,
          leaveEnrollmentId,
          sessionId: session.id,
          memberId: missed.member_id,
          tenantId: session.tenant_id,
          occurredAt: new Date().toISOString(),
        },
        client,
      );
      return { enrollmentId, sessionId: session.id, memberId: missed.member_id };
    });
  }

  /** The venue calls off one session. Seats are released; nobody's leave or make-up credit is touched. */
  async cancelSession(actor: TenantContext, sessionId: string, reason: string): Promise<Record<string, unknown>> {
    this.assertTemplateEditor(actor);
    return withClassesTransaction(this.pool, actor.tenantId, async (client) => {
      const session = await this.lockSession(client, sessionId, actor.tenantId, true);
      if (session.status === 'cancelled') return { sessionId, status: 'cancelled' };
      if (session.starts_at.getTime() <= Date.now()) throw new ApiException(409, 'CONFLICT');
      const released = await client.query<{ id: string }>(
        `UPDATE mod_classes.enrollment SET status = 'cancelled' WHERE session_id = $1 AND status = 'enrolled' RETURNING id`,
        [sessionId],
      );
      await client.query(`UPDATE mod_classes.class_session SET status = 'cancelled', enrolled_count = 0 WHERE id = $1`, [sessionId]);
      await this.audit.append({
        actorType: 'user',
        actorId: actor.userId,
        action: 'classes.session_cancelled',
        targetType: 'class_session',
        targetId: sessionId,
        metadata: { tenantId: actor.tenantId, membershipId: actor.membershipId, reason },
        client,
      });
      const ids = released.rows.map((row) => row.id);
      await this.publishSessionEvent(client, 'class.session_cancelled', sessionId, actor.tenantId, randomUUID(), ids);
      return { sessionId, status: 'cancelled' };
    });
  }

  async rescheduleSession(actor: TenantContext, sessionId: string, startsAt: Date, endsAt: Date): Promise<Record<string, unknown>> {
    this.assertTemplateEditor(actor);
    // The same length limits as a course template.
    const minutes = (endsAt.getTime() - startsAt.getTime()) / 60_000;
    if (startsAt.getTime() <= Date.now() || minutes < 15 || minutes > 360) throw new ApiException(400, 'VALIDATION_FAILED');
    return withClassesTransaction(this.pool, actor.tenantId, async (client) => {
      const session = await this.lockSession(client, sessionId, actor.tenantId);
      if (session.status !== 'scheduled' || session.starts_at.getTime() <= Date.now()) throw new ApiException(409, 'CONFLICT');
      const view = { sessionId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() };
      const same = await client.query(`SELECT 1 FROM mod_classes.class_session WHERE id = $1 AND starts_at = $2 AND ends_at = $3`, [
        sessionId,
        startsAt,
        endsAt,
      ]);
      if ((same.rowCount ?? 0) > 0) return view;
      // Someone already checked in for the old time; moving would mark them present at a class not yet held.
      const attended = await client.query(`SELECT 1 FROM mod_classes.attendance WHERE session_id = $1 LIMIT 1`, [sessionId]);
      if ((attended.rowCount ?? 0) > 0) throw new ApiException(409, 'ALREADY_CHECKED_IN');
      const clash = await client.query(`SELECT 1 FROM mod_classes.class_session WHERE template_id = $1 AND starts_at = $2 AND id <> $3`, [
        session.template_id,
        startsAt,
        sessionId,
      ]);
      if ((clash.rowCount ?? 0) > 0) throw new ApiException(409, 'CONFLICT');
      await client.query(
        `UPDATE mod_classes.class_session SET moved_from = COALESCE(moved_from, starts_at), starts_at = $2, ends_at = $3 WHERE id = $1`,
        [sessionId, startsAt, endsAt],
      );
      await this.audit.append({
        actorType: 'user',
        actorId: actor.userId,
        action: 'classes.session_rescheduled',
        targetType: 'class_session',
        targetId: sessionId,
        metadata: { tenantId: actor.tenantId, from: session.starts_at.toISOString(), to: view.startsAt },
        client,
      });
      const enrolled = await client.query<{ id: string }>(
        `SELECT id FROM mod_classes.enrollment WHERE session_id = $1 AND status = 'enrolled'`,
        [sessionId],
      );
      const ids = enrolled.rows.map((row) => row.id);
      await this.publishSessionEvent(client, 'class.session_changed', sessionId, actor.tenantId, randomUUID(), ids);
      return view;
    });
  }

  private async publishSessionEvent(
    client: PoolClient,
    name: 'class.session_cancelled' | 'class.session_changed',
    sessionId: string,
    tenantId: string,
    changeId: string,
    enrollmentIds: string[],
  ): Promise<void> {
    await this.events.publish(name, { sessionId, tenantId, changeId, enrollmentIds, occurredAt: new Date().toISOString() }, client);
  }

  async checkInQr(userId: string, sessionId: string, memberId: string): Promise<{ payload: string }> {
    if (!z.uuid().safeParse(memberId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    const session = await this.loadSession(sessionId);
    if (!session || session.status !== 'scheduled') throw new ApiException(404, 'NOT_FOUND');
    await this.requireMember(memberId, userId);
    const enrolled = await this.pool.query(
      `SELECT 1 FROM mod_classes.enrollment WHERE session_id = $1 AND member_id = $2 AND status = 'enrolled'`,
      [session.id, memberId],
    );
    if ((enrolled.rowCount ?? 0) === 0) throw new ApiException(409, 'NOT_ENROLLED');
    const version = tokenVersion(new Date());
    const startsAt = new Date(session.starts_at).toISOString();
    const token = signCheckInToken(this.env.CHECKIN_TOKEN_SECRET, {
      sessionId: session.id,
      memberId,
      tenantId: session.tenant_id,
      startsAt,
      version,
    });
    await withClassesTransaction(this.pool, session.tenant_id, async (client) => {
      await client.query(
        `INSERT INTO mod_classes.check_in_token (id, session_id, member_id, version, expires_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (session_id, member_id, version) DO NOTHING`,
        [randomUUID(), session.id, memberId, version, new Date(Date.now() + TOKEN_TTL_MS)],
      );
    });
    return { payload: checkInUrl(token) };
  }

  async checkInToken(token: string): Promise<Record<string, unknown>> {
    const claims = verifyCheckInToken(this.env.CHECKIN_TOKEN_SECRET, token);
    if (!claims) throw new ApiException(400, 'CHECKIN_INVALID');
    await this.limits.hit(`classes:checkin:${claims.sessionId}:${claims.memberId}`, 10, 60_000, 'RATE_LIMITED');
    const session = await this.loadSession(claims.sessionId);
    if (!session || session.tenant_id !== claims.tenantId || new Date(session.starts_at).toISOString() !== claims.startsAt) {
      throw new ApiException(400, 'CHECKIN_INVALID');
    }
    return this.writeAttendance(session, claims.memberId, 'qr', claims, null);
  }

  async staffCheckIn(actor: TenantContext, sessionId: string, memberId: string): Promise<Record<string, unknown>> {
    const session = await this.assertStaff(actor, sessionId, 'checkin');
    await this.limits.hit(`classes:checkin:${session.id}:${memberId}`, 10, 60_000, 'RATE_LIMITED');
    if (session.status !== 'scheduled') throw new ApiException(400, 'CHECKIN_INVALID');
    return this.writeAttendance(session, memberId, 'staff', null, null);
  }

  async overrideCheckIn(actor: TenantContext, sessionId: string, memberId: string, reason: string): Promise<Record<string, unknown>> {
    const trimmed = reason.trim();
    if (!trimmed) throw new ApiException(400, 'VALIDATION_FAILED');
    const session = await this.assertStaff(actor, sessionId, 'override');
    await this.limits.hit(`classes:checkin:${session.id}:${memberId}`, 10, 60_000, 'RATE_LIMITED');
    if (session.status !== 'scheduled') throw new ApiException(400, 'CHECKIN_INVALID');
    return this.writeAttendance(session, memberId, 'override', null, {
      reason: trimmed,
      actorId: actor.userId,
      membershipId: actor.membershipId,
    });
  }

  async expandHorizon(now = new Date()): Promise<{ templates: number; sessions: number }> {
    const templates = await this.pool.query<TemplateRow>(`${TEMPLATE_SQL} WHERE status = 'active' AND rrule IS NOT NULL`);
    let sessions = 0;
    for (const template of templates.rows) {
      sessions += await withClassesTransaction(this.pool, template.tenant_id, async (client) => this.syncSchedule(client, template, now));
    }
    return { templates: templates.rows.length, sessions };
  }

  async emitMissed(now = new Date()): Promise<number> {
    const tenants = await this.pool.query<{ tenant_id: string }>(
      `SELECT DISTINCT tenant_id FROM mod_classes.class_session WHERE status = 'scheduled' AND ends_at <= $1`,
      [now],
    );
    let count = 0;
    for (const tenant of tenants.rows) {
      count += await withClassesTransaction(this.pool, tenant.tenant_id, async (client) => {
        const inserted = await client.query<{ session_id: string; member_id: string; tenant_id: string }>(
          `INSERT INTO mod_classes.missed_notice (session_id, member_id, tenant_id, emitted_at)
           SELECT e.session_id, e.member_id, e.tenant_id, $2
           FROM mod_classes.enrollment AS e
           JOIN mod_classes.class_session AS s ON s.id = e.session_id
           WHERE e.tenant_id = $1
             AND e.status = 'enrolled'
             AND s.status = 'scheduled'
             AND s.ends_at <= $2
             AND NOT EXISTS (
               SELECT 1 FROM mod_classes.attendance AS a
               WHERE a.session_id = e.session_id AND a.member_id = e.member_id
             )
           ON CONFLICT (session_id, member_id) DO NOTHING
           RETURNING session_id, member_id, tenant_id`,
          [tenant.tenant_id, now],
        );
        const occurredAt = now.toISOString();
        for (const row of inserted.rows) {
          await this.events.publish(
            'attendance.missed',
            { memberId: row.member_id, sessionId: row.session_id, tenantId: row.tenant_id, occurredAt },
            client,
          );
        }
        return inserted.rowCount ?? 0;
      });
    }
    return count;
  }

  private assertTemplateEditor(actor: TenantContext): void {
    if (!TEMPLATE_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
  }

  private optionalRule(
    input: { rrule?: string; startLocalTime?: string; durationMinutes?: number; effectiveFrom?: string },
    now: Date,
  ): string | null {
    if (input.rrule === undefined && input.startLocalTime === undefined && input.durationMinutes === undefined) return null;
    if (!input.rrule || !input.startLocalTime || input.durationMinutes === undefined) throw new ApiException(400, 'VALIDATION_FAILED');
    const effectiveFrom = input.effectiveFrom ?? shanghaiDay(now);
    if (!effectiveFromAllowed(effectiveFrom, now)) throw new ApiException(400, 'VALIDATION_FAILED');
    const stored = composeSchedule({
      rrule: input.rrule,
      effectiveFrom,
      startLocalTime: input.startLocalTime,
      durationMinutes: input.durationMinutes,
    });
    if (!stored) throw new ApiException(400, 'VALIDATION_FAILED');
    return stored;
  }

  private async assertRefs(
    tenantId: string,
    input: { sportId: string; coachProfileId: string; locationId: string },
  ): Promise<void> {
    const sport = await this.pool.query(`SELECT 1 FROM core_sports.sports WHERE id = $1`, [input.sportId]);
    if ((sport.rowCount ?? 0) === 0) throw new ApiException(404, 'SPORT_NOT_FOUND');
    const coach = await this.pool.query(`SELECT 1 FROM mod_coaching.coach_profile WHERE id = $1 AND tenant_id = $2`, [
      input.coachProfileId,
      tenantId,
    ]);
    if ((coach.rowCount ?? 0) === 0) throw new ApiException(404, 'COACH_NOT_FOUND');
    const location = await this.pool.query(`SELECT 1 FROM core_tenancy.location WHERE id = $1 AND tenant_id = $2`, [
      input.locationId,
      tenantId,
    ]);
    if ((location.rowCount ?? 0) === 0) throw new ApiException(404, 'LOCATION_NOT_FOUND');
  }

  private async syncSchedule(client: PoolClient, template: TemplateRow, now: Date): Promise<number> {
    if (template.status !== 'active' || !template.rrule) return 0;
    const schedule = parseStoredRule(template.rrule);
    if (!schedule) return 0;
    const moved = await client.query<{ moved_from: Date }>(
      `SELECT moved_from FROM mod_classes.class_session WHERE template_id = $1 AND moved_from IS NOT NULL`,
      [template.id],
    );
    const vacated = new Set(moved.rows.map((row) => row.moved_from.getTime()));
    const occurrences = expandSchedule(schedule, now).filter((item) => !vacated.has(item.startsAt.getTime()));
    if (occurrences.length === 0) {
      await client.query(
        `DELETE FROM mod_classes.class_session
         WHERE template_id = $1 AND status = 'scheduled' AND enrolled_count = 0 AND starts_at >= $2 AND moved_from IS NULL`,
        [template.id, now],
      );
    } else {
      await client.query(
        `DELETE FROM mod_classes.class_session
         WHERE template_id = $1 AND status = 'scheduled' AND enrolled_count = 0 AND starts_at >= $2 AND moved_from IS NULL
           AND NOT (starts_at = ANY($3::timestamptz[]))`,
        [template.id, now, occurrences.map((item) => item.startsAt)],
      );
    }
    let created = 0;
    for (const occurrence of occurrences) {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO mod_classes.class_session
          (id, tenant_id, template_id, starts_at, ends_at, capacity, enrolled_count, status)
         VALUES ($1, $2, $3, $4, $5, $6, 0, 'scheduled')
         ON CONFLICT (template_id, starts_at) DO NOTHING
         RETURNING id`,
        [randomUUID(), template.tenant_id, template.id, occurrence.startsAt, occurrence.endsAt, template.capacity],
      );
      const sessionId = inserted.rows[0]?.id;
      if (!sessionId) continue;
      created += 1;
      await this.events.publish(
        'class.session_published',
        {
          sessionId,
          tenantId: template.tenant_id,
          templateId: template.id,
          startsAt: occurrence.startsAt.toISOString(),
        },
        client,
      );
    }
    return created;
  }

  private async requireMember(memberId: string, callerId: string): Promise<MemberGate> {
    const member = await this.loadMember(memberId);
    if (!member) throw new ApiException(404, 'MEMBER_NOT_FOUND');
    if (member.age < 14 && !member.consentGuardianId) throw new ApiException(409, 'GUARDIAN_REQUIRED');
    if (member.status !== 'active') throw new ApiException(409, 'MEMBER_NOT_ACTIVE');
    if (member.age < 14) {
      const linked = member.consentGuardianId === callerId || member.householdGuardianId === callerId;
      if (!linked) throw new ApiException(409, 'GUARDIAN_REQUIRED');
      return member;
    }
    if (member.accountId !== callerId && member.householdGuardianId !== callerId) throw new ApiException(403, 'FORBIDDEN');
    return member;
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

  private async lockSession(client: PoolClient, sessionId: string, tenantId: string, allowCancelled = false): Promise<SessionRow> {
    const rows = await client.query<SessionRow>(
      `SELECT id, tenant_id, template_id, starts_at, ends_at, capacity, enrolled_count, status::text AS status, NULL::uuid AS coach_user_id
       FROM mod_classes.class_session
       WHERE id = $1 AND tenant_id = $2
       FOR UPDATE`,
      [sessionId, tenantId],
    );
    const session = rows.rows[0];
    if (!session) throw new ApiException(404, 'NOT_FOUND');
    if (session.status !== 'scheduled' && !(allowCancelled && session.status === 'cancelled')) {
      throw new ApiException(409, 'CONFLICT');
    }
    return session;
  }

  private async enrollLocked(
    client: PoolClient,
    session: SessionRow,
    member: MemberGate,
    callerId: string,
    mode: 'single_session' | 'term',
    termEnrollmentId: string | null,
  ): Promise<EnrollmentRow> {
    const existing = await client.query<EnrollmentRow>(
      `SELECT id, tenant_id, session_id, member_id, guardian_user_id, mode::text AS mode,
              term_enrollment_id, status::text AS status, created_at, leave_at
       FROM mod_classes.enrollment
       WHERE session_id = $1 AND member_id = $2`,
      [session.id, member.id],
    );
    const current = existing.rows[0];
    if (current?.status === 'enrolled') return current;
    if (current?.leave_at) throw new ApiException(409, 'ENROLLMENT_ON_LEAVE');
    if (session.enrolled_count >= session.capacity) throw new ApiException(409, 'SESSION_FULL');
    const guardianUserId = member.householdGuardianId === callerId || member.consentGuardianId === callerId ? callerId : null;
    const bumped = await client.query(
      `UPDATE mod_classes.class_session
       SET enrolled_count = enrolled_count + 1
       WHERE id = $1 AND tenant_id = $2 AND enrolled_count < capacity`,
      [session.id, session.tenant_id],
    );
    if ((bumped.rowCount ?? 0) === 0) throw new ApiException(409, 'SESSION_FULL');
    session.enrolled_count += 1;
    const enrollmentId = current?.id ?? randomUUID();
    if (current) {
      await client.query(
        `UPDATE mod_classes.enrollment
         SET status = 'enrolled', mode = $2, term_enrollment_id = COALESCE($3, term_enrollment_id), guardian_user_id = $4,
             makeup_for_enrollment_id = NULL
         WHERE id = $1`,
        [current.id, mode, termEnrollmentId, guardianUserId],
      );
    } else {
      await client.query(
        `INSERT INTO mod_classes.enrollment
          (id, tenant_id, session_id, member_id, guardian_user_id, mode, term_enrollment_id, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'enrolled')`,
        [enrollmentId, session.tenant_id, session.id, member.id, guardianUserId, mode, termEnrollmentId],
      );
    }
    await this.events.publish(
      'class.enrollment_created',
      { enrollmentId, sessionId: session.id, memberId: member.id, tenantId: session.tenant_id },
      client,
    );
    return {
      id: enrollmentId,
      tenant_id: session.tenant_id,
      session_id: session.id,
      member_id: member.id,
      guardian_user_id: guardianUserId,
      mode,
      term_enrollment_id: termEnrollmentId ?? current?.term_enrollment_id ?? null,
      status: 'enrolled',
      created_at: current?.created_at ?? new Date(),
    };
  }

  private async assertStaff(actor: TenantContext, sessionId: string, mode: 'roster' | 'checkin' | 'override'): Promise<SessionRow> {
    const allowed = mode === 'override' ? OVERRIDE_ROLES : STAFF_ROLES;
    if (!allowed.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    const session = await this.loadSession(sessionId);
    if (!session || session.tenant_id !== actor.tenantId) throw new ApiException(404, 'NOT_FOUND');
    if (actor.role === 'coach' && session.coach_user_id !== actor.userId) throw new ApiException(403, 'FORBIDDEN');
    return session;
  }

  private async writeAttendance(
    session: SessionRow,
    memberId: string,
    method: 'staff' | 'qr' | 'override',
    claims: CheckInClaims | null,
    override: { reason: string; actorId: string; membershipId: string } | null,
  ): Promise<Record<string, unknown>> {
    const checkedInAt = new Date();
    return withClassesTransaction(this.pool, session.tenant_id, async (client) => {
      const locked = await client.query<{ status: string; starts_at: Date; ends_at: Date }>(
        `SELECT status::text AS status, starts_at, ends_at
         FROM mod_classes.class_session
         WHERE id = $1 AND tenant_id = $2
         FOR UPDATE`,
        [session.id, session.tenant_id],
      );
      const row = locked.rows[0];
      if (!row || row.status !== 'scheduled') throw new ApiException(400, 'CHECKIN_INVALID');
      const enrolled = await client.query(
        `SELECT 1 FROM mod_classes.enrollment WHERE session_id = $1 AND member_id = $2 AND status = 'enrolled'`,
        [session.id, memberId],
      );
      if ((enrolled.rowCount ?? 0) === 0) throw new ApiException(409, 'NOT_ENROLLED');
      const existing = await client.query(
        `SELECT 1 FROM mod_classes.attendance WHERE session_id = $1 AND member_id = $2`,
        [session.id, memberId],
      );
      if ((existing.rowCount ?? 0) > 0) throw new ApiException(409, 'ALREADY_CHECKED_IN');
      if (!override && !withinClassCheckInWindow(checkedInAt, row.starts_at, row.ends_at)) {
        throw new ApiException(409, 'CHECKIN_OUTSIDE_WINDOW');
      }
      if (claims) {
        const used = await client.query(
          `UPDATE mod_classes.check_in_token
           SET used_at = $4
           WHERE session_id = $1 AND member_id = $2 AND version = $3 AND used_at IS NULL AND expires_at > $4`,
          [session.id, memberId, claims.version, checkedInAt],
        );
        if ((used.rowCount ?? 0) === 0) throw new ApiException(400, 'CHECKIN_INVALID');
      }
      const attendanceId = randomUUID();
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO mod_classes.attendance
          (id, tenant_id, session_id, member_id, checked_in_at, method, override_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (session_id, member_id) DO NOTHING
         RETURNING id`,
        [attendanceId, session.tenant_id, session.id, memberId, checkedInAt, method, override?.reason ?? null],
      );
      const id = inserted.rows[0]?.id;
      if (!id) throw new ApiException(409, 'ALREADY_CHECKED_IN');
      if (override) {
        await this.audit.append({
          actorType: 'user',
          actorId: override.actorId,
          action: 'classes.check_in_override',
          targetType: 'class_session',
          targetId: session.id,
          metadata: {
            reason: override.reason,
            tenantId: session.tenant_id,
            memberId,
            membershipId: override.membershipId,
            attendanceId: id,
          },
          client,
        });
      }
      const checked = checkedInAt.toISOString();
      await this.events.publish(
        'attendance.checked_in',
        { memberId, sessionId: session.id, tenantId: session.tenant_id, attendanceId: id, checkedInAt: checked },
        client,
      );
      return {
        id,
        sessionId: session.id,
        memberId,
        tenantId: session.tenant_id,
        checkedInAt: checked,
        method,
        overrideReason: override?.reason ?? null,
      };
    });
  }

  private async tenantVerified(tenantId: string): Promise<boolean> {
    const rows = await this.pool.query<{ status: string }>(`SELECT status::text AS status FROM core_tenancy.merchant WHERE id = $1`, [
      tenantId,
    ]);
    return rows.rows[0]?.status === 'verified';
  }

  private async loadTemplate(id: string, client?: PoolClient): Promise<TemplateRow | null> {
    const executor = client ?? this.pool;
    const rows = await executor.query<TemplateRow>(`${TEMPLATE_SQL} WHERE id = $1`, [id]);
    return rows.rows[0] ?? null;
  }

  private async loadSession(id: string): Promise<SessionRow | null> {
    const rows = await this.pool.query<SessionRow>(`${SESSION_SQL} WHERE s.id = $1`, [id]);
    return rows.rows[0] ?? null;
  }
}

const SESSION_SQL = `SELECT s.id, s.tenant_id, s.template_id, s.starts_at, s.ends_at, s.capacity, s.enrolled_count,
  s.status::text AS status, m.user_id AS coach_user_id, t.weapon
  FROM mod_classes.class_session AS s
  JOIN mod_classes.class_template AS t ON t.id = s.template_id
  JOIN mod_coaching.coach_profile AS p ON p.id = t.coach_profile_id
  JOIN core_tenancy.staff_membership AS m ON m.id = p.staff_membership_id`;

function assertWeaponFilter(weapon: string | undefined): void {
  if (weapon !== undefined && !WEAPONS.has(weapon)) throw new ApiException(400, 'VALIDATION_FAILED');
}

function assertTemplateWeapon(sportId: string, weapon: string | null | undefined): void {
  if (weapon && sportId !== 'fencing') throw new ApiException(400, 'VALIDATION_FAILED');
}

function presentTemplate(row: TemplateRow): Record<string, unknown> {
  const schedule = row.rrule ? parseStoredRule(row.rrule) : null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    sportId: row.sport_id,
    coachProfileId: row.coach_profile_id,
    locationId: row.location_id,
    capacity: row.capacity,
    levelLabel: row.level_label,
    weapon: row.weapon,
    description: row.description,
    rrule: schedule?.rule ?? null,
    startLocalTime: schedule?.startLocalTime.slice(0, 5) ?? null,
    durationMinutes: schedule?.durationMinutes ?? null,
    effectiveFrom: schedule?.effectiveFrom ?? null,
    timezone: row.timezone,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function presentSession(row: SessionRow): Record<string, unknown> {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    templateId: row.template_id,
    weapon: row.weapon ?? null,
    startsAt: new Date(row.starts_at).toISOString(),
    endsAt: new Date(row.ends_at).toISOString(),
    capacity: row.capacity,
    enrolledCount: row.enrolled_count,
    status: row.status,
  };
}

function presentEnrollment(row: EnrollmentRow): Record<string, unknown> {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    sessionId: row.session_id,
    memberId: row.member_id,
    guardianUserId: row.guardian_user_id,
    mode: row.mode,
    termEnrollmentId: row.term_enrollment_id,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
  };
}
