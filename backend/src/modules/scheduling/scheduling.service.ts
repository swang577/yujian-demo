import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type Redis from 'ioredis';
import type { Pool, PoolClient } from 'pg';
import { orderCancelledSchema, orderPaidSchema } from '../../contracts/events/platform';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL, REDIS } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ApiException } from '../../core/kernel/http/api.exception';
import { currentIp } from '../../core/kernel/http/request-context';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { bullConnection } from '../../core/kernel/redis';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { acquireSlotLocks, releaseSlotLocks } from './scheduling.locks';
import {
  DISPLAY_TIMEZONE,
  type AvailabilityExceptionInput,
  type AvailabilityRuleInput,
  type ResourceType,
  coachUserIdOf,
  dateRangeError,
  defaultSlotMinutes,
  displayLocal,
  horizonDates,
  isExclusionViolation,
  isRealDate,
  isSlotMinutes,
  normalizeLocalTime,
  planSlots,
  rangesOverlap,
  slotsAreContiguous,
} from './scheduling.policy';
import { withSchedulingTransaction } from './scheduling.tx';
import { ModuleRef } from '@nestjs/core';
import { withRlsRole } from '../../core/kernel/db/rls';
import { BookingRulesService } from './booking-rules.service';
import { keepScheduled } from '../../core/kernel/jobs/keep-scheduled';

const QUEUE = 'scheduling-jobs';

type Sql = Pool | PoolClient;

interface SlotRow {
  id: string;
  tenant_id: string;
  resource_id: string;
  start_at: Date;
  end_at: Date;
  status: string;
}

interface ResourceRow {
  id: string;
  tenant_id: string;
  location_id: string;
  type: ResourceType;
  name: string;
  slot_minutes: number;
  display_index: number;
  sport_id: string | null;
  external_ref: unknown;
  status: string;
}

interface BookingRef {
  type: string;
  id: string;
}

interface LockGroup {
  tenantId: string;
  orderId: string;
  slotIds: string[];
}

export interface ResourceBody {
  locationId: string;
  type: ResourceType;
  name: string;
  slotMinutes?: number;
  displayIndex?: number;
  sportId?: string | null;
  externalRef?: { type: string; id: string } | null;
  coachUserId?: string;
}

export interface AvailabilityBody {
  rules: AvailabilityRuleInput[];
  exceptions?: (AvailabilityExceptionInput & { reason?: string })[];
}

@Injectable()
export class SchedulingService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(SchedulingService.name);
  private readonly connection: ConnectionOptions;
  private queue: Queue | undefined;
  private worker: Worker | undefined;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
  ) {
    this.connection = bullConnection(env.REDIS_URL);
  }

  onModuleInit(): void {
    this.events.subscribe({
      id: 'scheduling.order-paid',
      moduleId: 'scheduling',
      event: 'order.paid',
      handle: async (payload, _event, client) => {
        await this.confirmFromPaid(payload, client as PoolClient);
      },
    });
    this.events.subscribe({
      id: 'scheduling.order-cancelled',
      moduleId: 'scheduling',
      event: 'order.cancelled',
      handle: async (payload, _event, client) => {
        await this.releaseFromCancelled(payload, client as PoolClient);
      },
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.env.APP_ENV === 'test') return;
    this.queue = new Queue(QUEUE, { connection: this.connection });
    this.queue.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    await keepScheduled(this.queue, 'scheduling-generate-nightly', { pattern: '0 18 * * *' }, { name: 'generate', data: {} });
    await keepScheduled(this.queue, 'scheduling-sweep-holds', { pattern: '*/1 * * * *' }, { name: 'sweep', data: {} });
    await keepScheduled(this.queue, 'scheduling-no-shows', { pattern: '*/5 * * * *' }, { name: 'no-shows', data: {} });
    this.worker = new Worker(
      QUEUE,
      async (job) => {
        if (job.name === 'generate') await this.generateHorizon();
        else if (job.name === 'sweep') await this.sweepExpiredHolds();
        else if (job.name === 'no-shows') await this.moduleRef.get(BookingRulesService, { strict: false }).recordNoShows();
      },
      { connection: this.connection },
    );
    this.worker.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    this.worker.on('failed', (job) => {
      this.logger.error(job?.id ?? 'scheduling');
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }

  async listLocationSlots(input: {
    locationId: string;
    from?: string;
    to?: string;
    resourceType?: string;
  }): Promise<Record<string, unknown>> {
    await this.limits.hit(`scheduling:slots:${currentIp()}`, 120, 60_000, 'RATE_LIMITED');
    const range = this.readRange(input.from, input.to);
    if (input.resourceType && !isResourceType(input.resourceType)) throw new ApiException(400, 'VALIDATION_FAILED');
    const location = await this.pool.query<{ id: string; tenant_id: string }>(
      `SELECT id, tenant_id FROM core_tenancy.location WHERE id = $1`,
      [input.locationId],
    );
    const found = location.rows[0];
    if (!found) throw new ApiException(404, 'LOCATION_NOT_FOUND');
    const resources = await this.pool.query<ResourceRow>(
      `SELECT id, tenant_id, location_id, type::text AS type, name, slot_minutes, display_index, sport_id, external_ref, status::text AS status
       FROM mod_scheduling.resource
       WHERE tenant_id = $1 AND location_id = $2 AND status = 'active'
         AND ($3::text IS NULL OR type::text = $3)
       ORDER BY display_index, name, id`,
      [found.tenant_id, found.id, input.resourceType ?? null],
    );
    const ids = resources.rows.map((row) => row.id);
    const slots = ids.length
      ? await this.pool.query<SlotRow>(
          `SELECT id, tenant_id, resource_id, start_at, end_at, status::text AS status
           FROM mod_scheduling.slot
           WHERE resource_id = ANY($1::uuid[]) AND start_at >= $2 AND start_at < $3
           ORDER BY start_at, id`,
          [ids, range.start, range.end],
        )
      : { rows: [] as SlotRow[] };
    const grouped = new Map<string, SlotRow[]>();
    for (const slot of slots.rows) {
      const list = grouped.get(slot.resource_id) ?? [];
      list.push(slot);
      grouped.set(slot.resource_id, list);
    }
    return {
      timezone: DISPLAY_TIMEZONE,
      resources: resources.rows.map((resource) => ({
        id: resource.id,
        type: resource.type,
        name: resource.name,
        displayIndex: resource.display_index,
        slots: (grouped.get(resource.id) ?? []).map(mapSlot),
      })),
    };
  }

  async holdSlots(input: { slotIds: string[]; orderId: string; expiresAt: string }): Promise<{ holdId: string; slotIds: string[] }> {
    if (new Set(input.slotIds).size !== input.slotIds.length) throw new ApiException(400, 'VALIDATION_FAILED');
    const expires = new Date(input.expiresAt);
    if (Number.isNaN(expires.getTime()) || expires.getTime() <= Date.now()) throw new ApiException(409, 'HOLD_EXPIRED');
    const slots = await this.loadSlots(input.slotIds);
    if (slots.length !== input.slotIds.length) throw new ApiException(409, 'SLOT_UNAVAILABLE');
    const tenantId = slots[0]?.tenant_id;
    if (!tenantId || slots.some((slot) => slot.tenant_id !== tenantId)) throw new ApiException(409, 'SLOT_UNAVAILABLE');
    if (
      !slotsAreContiguous(
        slots.map((slot) => ({ resourceId: slot.resource_id, startAt: slot.start_at, endAt: slot.end_at })),
      )
    ) {
      throw new ApiException(400, 'SLOT_NOT_CONTIGUOUS');
    }
    if (slots.some((slot) => slot.status !== 'free')) throw new ApiException(409, 'SLOT_UNAVAILABLE');
    const locked = await acquireSlotLocks(this.redis, tenantId, input.slotIds, input.orderId, expires.getTime() - Date.now());
    if (!locked) throw new ApiException(409, 'SLOT_UNAVAILABLE');
    try {
      await withSchedulingTransaction(this.pool, tenantId, async (client) => {
        const current = await client.query<{ id: string; status: string }>(
          `SELECT id, status::text AS status FROM mod_scheduling.slot WHERE id = ANY($1::uuid[]) FOR UPDATE`,
          [input.slotIds],
        );
        if ((current.rowCount ?? 0) !== input.slotIds.length || current.rows.some((row) => row.status !== 'free')) {
          throw new ApiException(409, 'SLOT_UNAVAILABLE');
        }
        const updated = await client.query(
          `UPDATE mod_scheduling.slot
           SET status = 'held', hold_order_id = $2, hold_expires_at = $3, updated_at = now()
           WHERE id = ANY($1::uuid[]) AND status = 'free'`,
          [input.slotIds, input.orderId, expires.toISOString()],
        );
        if ((updated.rowCount ?? 0) !== input.slotIds.length) throw new ApiException(409, 'SLOT_UNAVAILABLE');
        const occurredAt = new Date().toISOString();
        await this.events.publish(
          'scheduling.slot_held',
          { tenantId, slotIds: input.slotIds, orderId: input.orderId, expiresAt: expires.toISOString(), occurredAt },
          client,
        );
      });
    } catch (error) {
      await releaseSlotLocks(this.redis, tenantId, input.slotIds, input.orderId);
      if (isExclusionViolation(error)) throw new ApiException(409, 'SLOT_UNAVAILABLE');
      throw error;
    }
    return { holdId: randomUUID(), slotIds: input.slotIds };
  }

  async releaseSlots(orderId: string): Promise<{ slotIds: string[] }> {
    const slotIds = await this.releaseOrder(orderId, 'released');
    return { slotIds };
  }

  async releaseBookedSlots(input: { tenantId: string; slotIds: string[]; orderId: string; reason: string }): Promise<{ slotIds: string[] }> {
    if (input.slotIds.length === 0) return { slotIds: [] };
    const refs = await this.bookingRefsForOrder(input.orderId);
    if (refs.length === 0) return { slotIds: [] };
    const slotIds = await withSchedulingTransaction(this.pool, input.tenantId, async (client) => {
      const updated = await client.query<{ id: string }>(
        `UPDATE mod_scheduling.slot
         SET status = 'free', booking_ref = NULL, updated_at = now()
         WHERE tenant_id = $1
           AND id = ANY($2::uuid[])
           AND status = 'booked'
           AND booking_ref IN (SELECT jsonb_array_elements($3::jsonb))
         RETURNING id`,
        [input.tenantId, input.slotIds, JSON.stringify(refs)],
      );
      const ids = updated.rows.map((row) => row.id);
      if (ids.length === 0) return ids;
      await this.events.publish(
        'scheduling.slot_released',
        {
          tenantId: input.tenantId,
          slotIds: ids,
          orderId: input.orderId,
          reason: input.reason,
          occurredAt: new Date().toISOString(),
        },
        client,
      );
      return ids;
    });
    return { slotIds };
  }

  /** `only` limits the confirm to one line's slots when an order holds slots for several bookings. */
  async confirmSlots(orderId: string, bookingRef: BookingRef, only?: string[]): Promise<{ slotIds: string[] }> {
    const slotIds = await this.confirmOrder(orderId, bookingRef, undefined, only);
    return { slotIds };
  }

  /** Book free slots for a booking that has no order, inside the caller's transaction. */
  async bookSlots(client: PoolClient, tenantId: string, slotIds: string[], ref: BookingRef): Promise<void> {
    await withRlsRole(client, 'mod_scheduling_rls', tenantId, async () => {
      const current = await client.query<{ status: string }>(
        `SELECT status::text AS status FROM mod_scheduling.slot WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
        [slotIds],
      );
      if (current.rows.length !== slotIds.length || current.rows.some((row) => row.status !== 'free')) {
        throw new ApiException(409, 'SLOT_UNAVAILABLE');
      }
      try {
        await client.query(
          `UPDATE mod_scheduling.slot SET status = 'booked', booking_ref = $2::jsonb, updated_at = now() WHERE id = ANY($1::uuid[])`,
          [slotIds, JSON.stringify(ref)],
        );
      } catch (error) {
        if (isExclusionViolation(error)) throw new ApiException(409, 'SLOT_UNAVAILABLE');
        throw error;
      }
      await this.events.publish(
        'scheduling.slot_confirmed',
        { tenantId, slotIds, orderId: null, bookingRef: ref, occurredAt: new Date().toISOString() },
        client,
      );
    });
  }

  /** Free every slot booked for one booking, inside the caller's transaction. */
  async releaseByRef(client: PoolClient, tenantId: string, ref: BookingRef, reason: string): Promise<string[]> {
    return withRlsRole(client, 'mod_scheduling_rls', tenantId, async () => {
      const updated = await client.query<{ id: string }>(
        `UPDATE mod_scheduling.slot SET status = 'free', booking_ref = NULL, updated_at = now()
         WHERE tenant_id = $1 AND status = 'booked' AND booking_ref = $2::jsonb
         RETURNING id`,
        [tenantId, JSON.stringify(ref)],
      );
      const slotIds = updated.rows.map((row) => row.id);
      if (slotIds.length > 0) {
        await this.events.publish(
          'scheduling.slot_released',
          { tenantId, slotIds, orderId: null, reason, occurredAt: new Date().toISOString() },
          client,
        );
      }
      return slotIds;
    });
  }

  async createResource(actor: TenantContext, body: ResourceBody): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    const minutes = body.slotMinutes ?? defaultSlotMinutes(body.type);
    if (!isSlotMinutes(minutes)) throw new ApiException(400, 'VALIDATION_FAILED');
    const externalRef = externalRefFor(body);
    const id = randomUUID();
    await withSchedulingTransaction(this.pool, actor.tenantId, async (client) => {
      const location = await client.query(
        `SELECT 1 FROM core_tenancy.location WHERE id = $1 AND tenant_id = $2`,
        [body.locationId, actor.tenantId],
      );
      if ((location.rowCount ?? 0) === 0) throw new ApiException(404, 'LOCATION_NOT_FOUND');
      await client.query(
        `INSERT INTO mod_scheduling.resource
          (id, tenant_id, location_id, type, name, slot_minutes, display_index, sport_id, external_ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
        [
          id,
          actor.tenantId,
          body.locationId,
          body.type,
          body.name,
          minutes,
          body.displayIndex ?? 0,
          body.sportId ?? null,
          externalRef ? JSON.stringify(externalRef) : null,
        ],
      );
      await this.events.publish(
        'scheduling.resources_updated',
        { tenantId: actor.tenantId, resourceId: id, change: 'created', occurredAt: new Date().toISOString() },
        client,
      );
    });
    return this.readResource(actor.tenantId, id);
  }

  async listResources(actor: TenantContext, locationId?: string, type?: string): Promise<{ resources: Record<string, unknown>[] }> {
    await this.tenancy.assertOperational(actor.tenantId);
    if (type && !isResourceType(type)) throw new ApiException(400, 'VALIDATION_FAILED');
    if (locationId && !isUuid(locationId)) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await withSchedulingTransaction(this.pool, actor.tenantId, async (client) => {
      const result = await client.query<ResourceRow>(
        `SELECT id, tenant_id, location_id, type::text AS type, name, slot_minutes, display_index, sport_id, external_ref, status::text AS status
         FROM mod_scheduling.resource
         WHERE ($1::uuid IS NULL OR location_id = $1)
           AND ($2::text IS NULL OR type::text = $2)
         ORDER BY display_index, name, id`,
        [locationId ?? null, type ?? null],
      );
      return result.rows;
    });
    return { resources: rows.map(mapResource) };
  }

  async replaceAvailability(actor: TenantContext, resourceId: string, body: AvailabilityBody): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    const rules = body.rules.map(normalizeRule);
    const exceptions = (body.exceptions ?? []).map(normalizeException);
    const dates = new Set(exceptions.map((item) => item.localDate));
    if (dates.size !== exceptions.length) throw new ApiException(400, 'VALIDATION_FAILED');
    await withSchedulingTransaction(this.pool, actor.tenantId, async (client) => {
      const resource = await client.query(`SELECT 1 FROM mod_scheduling.resource WHERE id = $1`, [resourceId]);
      if ((resource.rowCount ?? 0) === 0) throw new ApiException(404, 'RESOURCE_NOT_FOUND');
      await client.query(`DELETE FROM mod_scheduling.availability_rule WHERE resource_id = $1`, [resourceId]);
      await client.query(`DELETE FROM mod_scheduling.availability_exception WHERE resource_id = $1`, [resourceId]);
      for (const rule of rules) {
        await client.query(
          `INSERT INTO mod_scheduling.availability_rule
            (id, tenant_id, resource_id, day_of_week, start_local_time, end_local_time, effective_from, effective_to)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            randomUUID(),
            actor.tenantId,
            resourceId,
            rule.dayOfWeek,
            rule.startLocalTime,
            rule.endLocalTime,
            rule.effectiveFrom,
            rule.effectiveTo,
          ],
        );
      }
      for (const exception of exceptions) {
        await client.query(
          `INSERT INTO mod_scheduling.availability_exception
            (id, tenant_id, resource_id, local_date, closed, start_local_time, end_local_time, reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            randomUUID(),
            actor.tenantId,
            resourceId,
            exception.localDate,
            exception.closed,
            exception.startLocalTime,
            exception.endLocalTime,
            exception.reason,
          ],
        );
      }
      await this.events.publish(
        'scheduling.resources_updated',
        { tenantId: actor.tenantId, resourceId, change: 'availability_updated', occurredAt: new Date().toISOString() },
        client,
      );
    });
    await this.generateTenant(actor.tenantId);
    return { resourceId, rules, exceptions };
  }

  async createBlock(actor: TenantContext, resourceId: string, input: { startAt: string; endAt: string; reason: string }): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    const start = new Date(input.startAt);
    const end = new Date(input.endAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) throw new ApiException(400, 'VALIDATION_FAILED');
    await withSchedulingTransaction(this.pool, actor.tenantId, async (client) => {
      const resource = await client.query<{ type: ResourceType; external_ref: unknown }>(
        `SELECT type::text AS type, external_ref FROM mod_scheduling.resource WHERE id = $1`,
        [resourceId],
      );
      const row = resource.rows[0];
      if (!row) throw new ApiException(404, 'RESOURCE_NOT_FOUND');
      if (actor.role === 'coach') {
        if (row.type !== 'coach' || coachUserIdOf(row.external_ref) !== actor.userId) throw new ApiException(403, 'FORBIDDEN');
      }
      const overlap = await client.query(
        `SELECT 1 FROM mod_scheduling.slot
         WHERE resource_id = $1 AND status IN ('held', 'booked')
           AND tstzrange(start_at, end_at, '[)') && tstzrange($2::timestamptz, $3::timestamptz, '[)')`,
        [resourceId, start.toISOString(), end.toISOString()],
      );
      if ((overlap.rowCount ?? 0) > 0) throw new ApiException(409, 'SLOT_UNAVAILABLE');
      await client.query(
        `DELETE FROM mod_scheduling.slot
         WHERE resource_id = $1 AND status = 'free'
           AND tstzrange(start_at, end_at, '[)') && tstzrange($2::timestamptz, $3::timestamptz, '[)')`,
        [resourceId, start.toISOString(), end.toISOString()],
      );
      await client.query(
        `INSERT INTO mod_scheduling.slot (id, tenant_id, resource_id, start_at, end_at, status)
         VALUES ($1, $2, $3, $4, $5, 'blocked')`,
        [randomUUID(), actor.tenantId, resourceId, start.toISOString(), end.toISOString()],
      );
      const occurredAt = new Date().toISOString();
      await this.events.publish(
        'scheduling.slot_blocked',
        {
          tenantId: actor.tenantId,
          resourceId,
          startAt: start.toISOString(),
          endAt: end.toISOString(),
          actorMembershipId: actor.membershipId,
          occurredAt,
        },
        client,
      );
      await this.audit.append({
        actorType: 'user',
        actorId: actor.userId,
        action: 'scheduling.slot_blocked',
        targetType: 'resource',
        targetId: resourceId,
        metadata: { tenantId: actor.tenantId, reason: input.reason, startAt: start.toISOString(), endAt: end.toISOString() },
        client,
      });
    });
    return { resourceId, startAt: start.toISOString(), endAt: end.toISOString(), status: 'blocked' };
  }

  async getSchedule(actor: TenantContext, resourceId: string, from?: string, to?: string): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    const range = this.readRange(from, to);
    const resource = await withSchedulingTransaction(this.pool, actor.tenantId, async (client) => {
      const result = await client.query<ResourceRow>(
        `SELECT id, tenant_id, location_id, type::text AS type, name, slot_minutes, display_index, sport_id, external_ref, status::text AS status
         FROM mod_scheduling.resource WHERE id = $1`,
        [resourceId],
      );
      return result.rows[0] ?? null;
    });
    if (!resource) throw new ApiException(404, 'RESOURCE_NOT_FOUND');
    if (resource.type === 'coach') {
      const coachUserId = coachUserIdOf(resource.external_ref);
      if (!coachUserId) {
        if (actor.role === 'coach') throw new ApiException(403, 'FORBIDDEN');
      } else {
        await this.tenancy.assertCanViewCoachSchedule(actor, coachUserId);
      }
    }
    const slots = await withSchedulingTransaction(this.pool, actor.tenantId, async (client) => {
      const result = await client.query<SlotRow>(
        `SELECT id, tenant_id, resource_id, start_at, end_at, status::text AS status
         FROM mod_scheduling.slot
         WHERE resource_id = $1 AND start_at >= $2 AND start_at < $3
         ORDER BY start_at, id`,
        [resourceId, range.start, range.end],
      );
      return result.rows;
    });
    return {
      timezone: DISPLAY_TIMEZONE,
      resource: {
        id: resource.id,
        type: resource.type,
        name: resource.name,
        displayIndex: resource.display_index,
        slots: slots.map(mapSlot),
      },
    };
  }

  async generateHorizon(now = new Date()): Promise<{ tenants: number; horizon: string }> {
    const { horizon } = horizonDates(now);
    const tenants = await this.pool.query<{ tenant_id: string }>(
      `SELECT DISTINCT tenant_id FROM mod_scheduling.resource WHERE status = 'active'`,
    );
    for (const tenant of tenants.rows) await this.generateTenant(tenant.tenant_id, now);
    return { tenants: tenants.rows.length, horizon };
  }

  async sweepExpiredHolds(now = new Date()): Promise<number> {
    const locks: LockGroup[] = [];
    const count = await withTransaction(this.pool, async (client) => {
      const updated = await client.query<{ id: string; tenant_id: string; hold_order_id: string }>(
        `WITH expired AS (
           SELECT id, tenant_id, hold_order_id
           FROM mod_scheduling.slot
           WHERE status = 'held' AND hold_expires_at IS NOT NULL AND hold_expires_at < $1
           FOR UPDATE
         )
         UPDATE mod_scheduling.slot AS slot
         SET status = 'free', hold_order_id = NULL, hold_expires_at = NULL, booking_ref = NULL, updated_at = now()
         FROM expired
         WHERE slot.id = expired.id
         RETURNING expired.id, expired.tenant_id, expired.hold_order_id`,
        [now],
      );
      const groups = groupSlots(updated.rows);
      const occurredAt = new Date().toISOString();
      for (const group of groups) {
        await this.events.publish(
          'scheduling.slot_released',
          { tenantId: group.tenantId, slotIds: group.slotIds, orderId: group.orderId, reason: 'hold_expired', occurredAt },
          client,
        );
        locks.push(group);
      }
      return updated.rowCount ?? 0;
    });
    for (const group of locks) await releaseSlotLocks(this.redis, group.tenantId, group.slotIds, group.orderId);
    return count;
  }

  private async confirmFromPaid(payload: unknown, client: PoolClient): Promise<void> {
    const event = orderPaidSchema.parse(payload);
    // Several bookings in one order: each owning module confirms its own slots under its own reference.
    if (event.lines.filter((line) => isBookingRef(line.metadata.bookingRef)).length > 1) return;
    await this.confirmOrder(event.orderId, bookingRefFromLines(event.lines), client);
  }

  private async releaseFromCancelled(payload: unknown, client: PoolClient): Promise<void> {
    const event = orderCancelledSchema.parse(payload);
    await this.releaseOrder(event.orderId, event.reason, client);
  }

  private async confirmOrder(
    orderId: string,
    bookingRef: BookingRef | null,
    client?: PoolClient,
    only?: string[],
  ): Promise<string[]> {
    const locks: LockGroup[] = [];
    const slotIds = await this.withDb(client, async (db) => {
      const updated = await db.query<{ id: string; tenant_id: string; hold_order_id: string }>(
        `WITH held AS (
           SELECT id, tenant_id, hold_order_id
           FROM mod_scheduling.slot
           WHERE hold_order_id = $1 AND status = 'held' AND ($3::uuid[] IS NULL OR id = ANY($3::uuid[]))
           FOR UPDATE
         )
         UPDATE mod_scheduling.slot AS slot
         SET status = 'booked', hold_order_id = NULL, hold_expires_at = NULL, booking_ref = $2::jsonb, updated_at = now()
         FROM held
         WHERE slot.id = held.id
         RETURNING held.id, held.tenant_id, held.hold_order_id`,
        [orderId, bookingRef ? JSON.stringify(bookingRef) : null, only ?? null],
      );
      const groups = groupSlots(updated.rows);
      const occurredAt = new Date().toISOString();
      const ids: string[] = [];
      for (const group of groups) {
        await this.events.publish(
          'scheduling.slot_confirmed',
          { tenantId: group.tenantId, slotIds: group.slotIds, orderId, bookingRef, occurredAt },
          db,
        );
        locks.push(group);
        ids.push(...group.slotIds);
      }
      return ids;
    });
    for (const group of locks) await releaseSlotLocks(this.redis, group.tenantId, group.slotIds, group.orderId);
    return slotIds;
  }

  private async releaseOrder(orderId: string, reason: string, client?: PoolClient): Promise<string[]> {
    const locks: LockGroup[] = [];
    const slotIds = await this.withDb(client, async (db) => {
      const updated = await db.query<{ id: string; tenant_id: string; hold_order_id: string }>(
        `WITH held AS (
           SELECT id, tenant_id, hold_order_id
           FROM mod_scheduling.slot
           WHERE hold_order_id = $1 AND status = 'held'
           FOR UPDATE
         )
         UPDATE mod_scheduling.slot AS slot
         SET status = 'free', hold_order_id = NULL, hold_expires_at = NULL, booking_ref = NULL, updated_at = now()
         FROM held
         WHERE slot.id = held.id
         RETURNING held.id, held.tenant_id, held.hold_order_id`,
        [orderId],
      );
      const groups = groupSlots(updated.rows);
      const occurredAt = new Date().toISOString();
      const ids: string[] = [];
      for (const group of groups) {
        await this.events.publish(
          'scheduling.slot_released',
          { tenantId: group.tenantId, slotIds: group.slotIds, orderId, reason, occurredAt },
          db,
        );
        locks.push(group);
        ids.push(...group.slotIds);
      }
      return ids;
    });
    for (const group of locks) await releaseSlotLocks(this.redis, group.tenantId, group.slotIds, group.orderId);
    return slotIds;
  }

  private async generateTenant(tenantId: string, now = new Date()): Promise<void> {
    const window = horizonDates(now);
    const windowStart = new Date(`${window.today}T00:00:00+08:00`);
    const windowEnd = new Date(`${addOne(window.horizon)}T00:00:00+08:00`);
    await withTransaction(this.pool, async (client) => {
      const resources = await client.query<{ id: string; slot_minutes: number }>(
        `SELECT id, slot_minutes FROM mod_scheduling.resource WHERE tenant_id = $1 AND status = 'active' ORDER BY id`,
        [tenantId],
      );
      for (const resource of resources.rows) {
        const rules = await client.query<{
          day_of_week: number;
          start_local_time: string;
          end_local_time: string;
          effective_from: string;
          effective_to: string | null;
        }>(
          `SELECT day_of_week, start_local_time::text AS start_local_time, end_local_time::text AS end_local_time,
                  to_char(effective_from, 'YYYY-MM-DD') AS effective_from,
                  to_char(effective_to, 'YYYY-MM-DD') AS effective_to
           FROM mod_scheduling.availability_rule WHERE resource_id = $1`,
          [resource.id],
        );
        const exceptions = await client.query<{
          local_date: string;
          closed: boolean;
          start_local_time: string | null;
          end_local_time: string | null;
        }>(
          `SELECT to_char(local_date, 'YYYY-MM-DD') AS local_date, closed,
                  start_local_time::text AS start_local_time, end_local_time::text AS end_local_time
           FROM mod_scheduling.availability_exception WHERE resource_id = $1`,
          [resource.id],
        );
        const blocked = await client.query<{ start_at: Date; end_at: Date }>(
          `SELECT start_at, end_at FROM mod_scheduling.slot WHERE resource_id = $1 AND status = 'blocked'`,
          [resource.id],
        );
        const planned = planSlots({
          slotMinutes: resource.slot_minutes,
          dates: window.dates,
          rules: rules.rows.map((rule) => ({
            dayOfWeek: rule.day_of_week,
            startLocalTime: rule.start_local_time,
            endLocalTime: rule.end_local_time,
            effectiveFrom: rule.effective_from,
            effectiveTo: rule.effective_to,
          })),
          exceptions: exceptions.rows.map((exception) => ({
            localDate: exception.local_date,
            closed: exception.closed,
            startLocalTime: exception.start_local_time,
            endLocalTime: exception.end_local_time,
          })),
        }).filter((slot) => !blocked.rows.some((block) => rangesOverlap(slot, { start: block.start_at, end: block.end_at })));
        await client.query(
          `DELETE FROM mod_scheduling.slot AS free_slot
           USING mod_scheduling.slot AS blocked_slot
           WHERE free_slot.resource_id = $1
             AND free_slot.status = 'free'
             AND blocked_slot.resource_id = free_slot.resource_id
             AND blocked_slot.status = 'blocked'
             AND tstzrange(blocked_slot.start_at, blocked_slot.end_at, '[)') && tstzrange(free_slot.start_at, free_slot.end_at, '[)')`,
          [resource.id],
        );
        await client.query(
          `DELETE FROM mod_scheduling.slot
           WHERE resource_id = $1 AND status = 'free' AND start_at >= $2 AND start_at < $3
             AND NOT (start_at = ANY($4::timestamptz[]))`,
          [resource.id, windowStart, windowEnd, planned.map((slot) => slot.start)],
        );
        for (const slot of planned) {
          await client.query(
            `INSERT INTO mod_scheduling.slot (id, tenant_id, resource_id, start_at, end_at, status)
             VALUES ($1, $2, $3, $4, $5, 'free')
             ON CONFLICT (resource_id, start_at) DO UPDATE
             SET end_at = EXCLUDED.end_at, updated_at = now()
             WHERE slot.status = 'free'`,
            [randomUUID(), tenantId, resource.id, slot.start.toISOString(), slot.end.toISOString()],
          );
        }
      }
      await client.query(
        `INSERT INTO mod_scheduling.slot_generation_cursor (tenant_id, last_run_at, horizon_date)
         VALUES ($1, now(), $2)
         ON CONFLICT (tenant_id) DO UPDATE SET last_run_at = now(), horizon_date = EXCLUDED.horizon_date`,
        [tenantId, window.horizon],
      );
    });
  }

  private async readResource(tenantId: string, resourceId: string): Promise<Record<string, unknown>> {
    const row = await withSchedulingTransaction(this.pool, tenantId, async (client) => {
      const result = await client.query<ResourceRow>(
        `SELECT id, tenant_id, location_id, type::text AS type, name, slot_minutes, display_index, sport_id, external_ref, status::text AS status
         FROM mod_scheduling.resource WHERE id = $1`,
        [resourceId],
      );
      return result.rows[0] ?? null;
    });
    if (!row) throw new ApiException(404, 'RESOURCE_NOT_FOUND');
    return mapResource(row);
  }

  private async bookingRefsForOrder(orderId: string): Promise<BookingRef[]> {
    const rows = await this.pool.query<{ ref_type: string | null; ref_id: string | null; metadata: unknown }>(
      `SELECT ref_type, ref_id, metadata FROM core_commerce.order_line WHERE order_id = $1`,
      [orderId],
    );
    const refs: BookingRef[] = [];
    const seen = new Set<string>();
    for (const row of rows.rows) {
      const metadata = row.metadata && typeof row.metadata === 'object' ? (row.metadata as { bookingRef?: unknown }) : {};
      const fromLine = row.ref_type && row.ref_id ? { type: row.ref_type, id: row.ref_id } : null;
      for (const candidate of [isBookingRef(metadata.bookingRef) ? metadata.bookingRef : null, fromLine]) {
        if (!candidate || seen.has(`${candidate.type}:${candidate.id}`)) continue;
        seen.add(`${candidate.type}:${candidate.id}`);
        refs.push({ type: candidate.type, id: candidate.id });
      }
    }
    return refs;
  }

  private async loadSlots(slotIds: readonly string[]): Promise<SlotRow[]> {
    const result = await this.pool.query<SlotRow>(
      `SELECT id, tenant_id, resource_id, start_at, end_at, status::text AS status
       FROM mod_scheduling.slot WHERE id = ANY($1::uuid[])`,
      [slotIds],
    );
    return result.rows;
  }

  private readRange(from: string | undefined, to: string | undefined): { start: Date; end: Date } {
    const problem = dateRangeError(from ?? '', to ?? '');
    if (problem === 'VALIDATION_FAILED') throw new ApiException(400, 'VALIDATION_FAILED');
    if (problem === 'INVALID_DATE_RANGE') throw new ApiException(400, 'INVALID_DATE_RANGE');
    return {
      start: new Date(`${from}T00:00:00+08:00`),
      end: new Date(`${addOne(to ?? '')}T00:00:00+08:00`),
    };
  }

  private async withDb<T>(client: PoolClient | undefined, fn: (db: Sql) => Promise<T>): Promise<T> {
    if (client) return fn(client);
    return withTransaction(this.pool, fn);
  }
}

function addOne(date: string): string {
  const utc = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000);
  return utc.toISOString().slice(0, 10);
}

function mapSlot(row: SlotRow): Record<string, unknown> {
  return {
    id: row.id,
    startAt: row.start_at.toISOString(),
    endAt: row.end_at.toISOString(),
    status: row.status,
    displayLocal: displayLocal(row.start_at, row.end_at),
  };
}

function mapResource(row: ResourceRow): Record<string, unknown> {
  return {
    id: row.id,
    locationId: row.location_id,
    type: row.type,
    name: row.name,
    slotMinutes: row.slot_minutes,
    displayIndex: row.display_index,
    sportId: row.sport_id,
    externalRef: row.external_ref,
    status: row.status,
  };
}

function externalRefFor(body: ResourceBody): { type: string; id: string } | null {
  if (body.type === 'coach' && body.coachUserId) return { type: 'user', id: body.coachUserId };
  return body.externalRef ?? null;
}

function normalizeRule(rule: AvailabilityRuleInput): AvailabilityRuleInput {
  const startLocalTime = normalizeLocalTime(rule.startLocalTime);
  const endLocalTime = normalizeLocalTime(rule.endLocalTime);
  if (!startLocalTime || !endLocalTime || startLocalTime >= endLocalTime) throw new ApiException(400, 'VALIDATION_FAILED');
  if (!isRealDate(rule.effectiveFrom) || (rule.effectiveTo !== null && !isRealDate(rule.effectiveTo))) {
    throw new ApiException(400, 'VALIDATION_FAILED');
  }
  if (rule.effectiveTo && rule.effectiveTo < rule.effectiveFrom) throw new ApiException(400, 'VALIDATION_FAILED');
  return { ...rule, startLocalTime, endLocalTime, effectiveTo: rule.effectiveTo };
}

function normalizeException(exception: AvailabilityExceptionInput & { reason?: string }): AvailabilityExceptionInput & { reason: string | null } {
  const startLocalTime = exception.startLocalTime ? normalizeLocalTime(exception.startLocalTime) : null;
  const endLocalTime = exception.endLocalTime ? normalizeLocalTime(exception.endLocalTime) : null;
  if ((exception.startLocalTime && !startLocalTime) || (exception.endLocalTime && !endLocalTime)) {
    throw new ApiException(400, 'VALIDATION_FAILED');
  }
  if (!exception.closed && (!startLocalTime || !endLocalTime || startLocalTime >= endLocalTime)) {
    throw new ApiException(400, 'VALIDATION_FAILED');
  }
  return {
    localDate: exception.localDate,
    closed: exception.closed,
    startLocalTime: exception.closed ? null : startLocalTime,
    endLocalTime: exception.closed ? null : endLocalTime,
    reason: exception.reason ?? null,
  };
}

function groupSlots(rows: readonly { id: string; tenant_id: string; hold_order_id: string }[]): LockGroup[] {
  const groups = new Map<string, LockGroup>();
  for (const row of rows) {
    const key = `${row.tenant_id}:${row.hold_order_id}`;
    const group = groups.get(key) ?? { tenantId: row.tenant_id, orderId: row.hold_order_id, slotIds: [] };
    group.slotIds.push(row.id);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function bookingRefFromLines(
  lines: readonly { refType: string | null; refId: string | null; metadata: Record<string, unknown> }[],
): BookingRef | null {
  for (const line of lines) {
    const meta = line.metadata.bookingRef;
    if (isBookingRef(meta)) return meta;
  }
  for (const line of lines) {
    if (line.refType && line.refId) return { type: line.refType, id: line.refId };
  }
  return null;
}

function isBookingRef(value: unknown): value is BookingRef {
  if (!value || typeof value !== 'object') return false;
  const ref = value as { type?: unknown; id?: unknown };
  return typeof ref.type === 'string' && ref.type.length > 0 && typeof ref.id === 'string' && ref.id.length > 0;
}

function isResourceType(value: string): value is ResourceType {
  return value === 'court' || value === 'piste' || value === 'coach' || value === 'room';
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
