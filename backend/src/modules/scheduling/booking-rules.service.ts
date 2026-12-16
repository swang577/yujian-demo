import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { maskPhone } from '../../core/identity/phone';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import { FIELD_ENCRYPTION } from '../../ports/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withRlsRole } from '../../core/kernel/db/rls';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { REDIS } from '../../core/config/tokens';
import { shanghaiDay } from '../../core/kernel/security/hash';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import {
  DEFAULT_ADVANCE_DAYS,
  DEFAULT_RULES,
  NO_SHOW_GRACE_MS,
  NO_SHOW_LOOKBACK_MS,
  type BookingRefType,
  type BookingRules,
} from './booking-terms';
import { addCalendarDays, maskCustomerName } from './scheduling.policy';

export const SCHEDULING_ROLE = 'mod_scheduling_rls';
const RELEASE_LOCK = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";
const LOCK_MS = 20_000;
const LOCK_WAIT_MS = 8_000;
const STRIKE_ROLES = new Set(['owner', 'manager', 'front_desk']);
const RULE_EDITORS = new Set(['owner', 'manager']);

interface RuleRow {
  advance_days: number;
  cancel_cutoff_hours: number;
  max_bookings_per_day: number | null;
  no_show_threshold: number | null;
  suspension_days: number;
}

export interface AppBookingCheck {
  tenantId: string;
  locationId: string;
  userId: string;
  startAt: Date;
  excludeId?: string;
}

@Injectable()
export class BookingRulesService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(FIELD_ENCRYPTION) private readonly encryption: FieldEncryptionPort,
  ) {}

  async rulesFor(tenantId: string, locationId: string): Promise<BookingRules> {
    const rows = await this.pool.query<RuleRow>(
      `SELECT advance_days, cancel_cutoff_hours, max_bookings_per_day, no_show_threshold, suspension_days
       FROM mod_scheduling.booking_rule WHERE tenant_id = $1 AND location_id = $2`,
      [tenantId, locationId],
    );
    const row = rows.rows[0];
    if (!row) return { ...DEFAULT_RULES };
    return {
      advanceDays: row.advance_days,
      cancelCutoffHours: row.cancel_cutoff_hours,
      maxBookingsPerDay: row.max_bookings_per_day,
      noShowThreshold: row.no_show_threshold,
      suspensionDays: row.suspension_days,
    };
  }

  async publicRules(locationId: string): Promise<BookingRules & { locationId: string }> {
    const location = await this.pool.query<{ tenant_id: string }>(`SELECT tenant_id FROM core_tenancy.location WHERE id = $1`, [locationId]);
    const tenantId = location.rows[0]?.tenant_id;
    if (!tenantId) throw new ApiException(404, 'LOCATION_NOT_FOUND');
    return { locationId, ...(await this.rulesFor(tenantId, locationId)) };
  }

  async save(actor: TenantContext, locationId: string, patch: Partial<BookingRules>): Promise<BookingRules & { locationId: string }> {
    if (!RULE_EDITORS.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    await this.tenancy.assertOperational(actor.tenantId);
    const location = await this.pool.query(`SELECT 1 FROM core_tenancy.location WHERE id = $1 AND tenant_id = $2`, [locationId, actor.tenantId]);
    if ((location.rowCount ?? 0) === 0) throw new ApiException(404, 'LOCATION_NOT_FOUND');
    const current = await this.rulesFor(actor.tenantId, locationId);
    const next: BookingRules = {
      advanceDays: patch.advanceDays ?? current.advanceDays,
      cancelCutoffHours: patch.cancelCutoffHours ?? current.cancelCutoffHours,
      maxBookingsPerDay: patch.maxBookingsPerDay === undefined ? current.maxBookingsPerDay : patch.maxBookingsPerDay,
      noShowThreshold: patch.noShowThreshold === undefined ? current.noShowThreshold : patch.noShowThreshold,
      suspensionDays: patch.suspensionDays ?? current.suspensionDays,
    };
    await withTransaction(this.pool, async (client) => {
      await withRlsRole(client, SCHEDULING_ROLE, actor.tenantId, async () => {
        await client.query(
          `INSERT INTO mod_scheduling.booking_rule
            (tenant_id, location_id, advance_days, cancel_cutoff_hours, max_bookings_per_day, no_show_threshold, suspension_days)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (tenant_id, location_id) DO UPDATE SET
             advance_days = EXCLUDED.advance_days, cancel_cutoff_hours = EXCLUDED.cancel_cutoff_hours,
             max_bookings_per_day = EXCLUDED.max_bookings_per_day, no_show_threshold = EXCLUDED.no_show_threshold,
             suspension_days = EXCLUDED.suspension_days, updated_at = now()`,
          [actor.tenantId, locationId, next.advanceDays, next.cancelCutoffHours, next.maxBookingsPerDay, next.noShowThreshold, next.suspensionDays],
        );
        await this.audit.append({
          actorType: 'user',
          actorId: actor.userId,
          action: 'scheduling.booking_rules_saved',
          targetType: 'location',
          targetId: locationId,
          metadata: { tenantId: actor.tenantId, membershipId: actor.membershipId, ...next },
          client,
        });
      });
    });
    return { locationId, ...next };
  }

  async suspendedUntil(tenantId: string, userId: string): Promise<Date | null> {
    const rows = await this.pool.query<{ ends_at: Date | null }>(
      `SELECT max(ends_at) AS ends_at FROM mod_scheduling.booking_suspension
       WHERE tenant_id = $1 AND user_id = $2 AND lifted_at IS NULL AND ends_at > now()`,
      [tenantId, userId],
    );
    return rows.rows[0]?.ends_at ?? null;
  }

  async assertNotSuspended(tenantId: string, userId: string): Promise<void> {
    if (await this.suspendedUntil(tenantId, userId)) throw new ApiException(403, 'BOOKING_SUSPENDED');
  }

  async strikes(tenantId: string, userId: string): Promise<number> {
    const rows = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mod_scheduling.no_show
       WHERE tenant_id = $1 AND user_id = $2 AND waived_at IS NULL AND suspension_id IS NULL`,
      [tenantId, userId],
    );
    return rows.rows[0]?.n ?? 0;
  }

  async status(userId: string, tenantId: string): Promise<Record<string, unknown>> {
    const until = await this.suspendedUntil(tenantId, userId);
    return { tenantId, suspendedUntil: until?.toISOString() ?? null, currentStrikes: await this.strikes(tenantId, userId) };
  }

  /** Why this account may not make this app booking now, or null. Staff bookings never go through here. */
  async blockReason(input: AppBookingCheck): Promise<'BOOKING_SUSPENDED' | 'BOOKING_TOO_FAR_AHEAD' | 'BOOKING_LIMIT_REACHED' | null> {
    if (await this.suspendedUntil(input.tenantId, input.userId)) return 'BOOKING_SUSPENDED';
    const rules = await this.rulesFor(input.tenantId, input.locationId);
    const localDate = shanghaiDay(input.startAt);
    // At the maximum the slot generation horizon is the limit; only a tighter rule needs its own check.
    if (rules.advanceDays < DEFAULT_ADVANCE_DAYS && localDate > addCalendarDays(shanghaiDay(new Date()), rules.advanceDays)) {
      return 'BOOKING_TOO_FAR_AHEAD';
    }
    if (rules.maxBookingsPerDay !== null) {
      let count = 0;
      for (const source of this.extensions.bookingUsageSources()) {
        count += await source.countOnDay({
          tenantId: input.tenantId,
          locationId: input.locationId,
          userId: input.userId,
          localDate,
          excludeId: input.excludeId,
        });
      }
      if (count >= rules.maxBookingsPerDay) return 'BOOKING_LIMIT_REACHED';
    }
    return null;
  }

  async assertAppBooking(input: AppBookingCheck): Promise<BookingRules> {
    const reason = await this.blockReason(input);
    if (reason) throw new ApiException(reason === 'BOOKING_SUSPENDED' ? 403 : 409, reason);
    return this.rulesFor(input.tenantId, input.locationId);
  }

  /** Serialise one account's bookings so two requests cannot both pass the daily limit. */
  async withBookerLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    const key = `sched:booker:${userId}`;
    const token = randomUUID();
    const deadline = Date.now() + LOCK_WAIT_MS;
    while ((await this.redis.set(key, token, 'PX', LOCK_MS, 'NX')) !== 'OK') {
      if (Date.now() > deadline) throw new ApiException(409, 'CONFLICT');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    try {
      return await fn();
    } finally {
      await this.redis.eval(RELEASE_LOCK, 1, key, token);
    }
  }

  /** Turn ended, unattended app bookings into no-shows and suspend accounts that reach the threshold. */
  async recordNoShows(now = new Date()): Promise<number> {
    const epoch = await this.pool.query<{ started_at: Date }>(`SELECT started_at FROM mod_scheduling.no_show_epoch`);
    const started = epoch.rows[0]?.started_at;
    if (!started) return 0;
    const after = new Date(Math.max(started.getTime(), now.getTime() - NO_SHOW_LOOKBACK_MS));
    const before = new Date(now.getTime() - NO_SHOW_GRACE_MS);
    let recorded = 0;
    // A play day can start before the earliest end time looked at, so reach one day further back.
    const since = new Date(after.getTime() - 24 * 60 * 60 * 1000);
    const attended = (await Promise.all(this.extensions.bookingUsageSources().map((source) => source.attendedDays(since)))).flat();
    if (attended.length === 0) return 0;
    for (const source of this.extensions.bookingUsageSources()) {
      const candidates = await source.noShowCandidates(after, before, attended);
      for (const candidate of candidates) {
        const rules = await this.rulesFor(candidate.tenantId, candidate.locationId);
        recorded += await withTransaction(this.pool, async (client) =>
          withRlsRole(client, SCHEDULING_ROLE, candidate.tenantId, async () => {
            await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`no-show:${candidate.tenantId}:${candidate.userId}`]);
            const id = randomUUID();
            const inserted = await client.query(
              `INSERT INTO mod_scheduling.no_show (id, tenant_id, location_id, user_id, ref_type, ref_id, ended_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (ref_type, ref_id) DO NOTHING`,
              [id, candidate.tenantId, candidate.locationId, candidate.userId, candidate.refType, candidate.refId, candidate.endAt],
            );
            if ((inserted.rowCount ?? 0) === 0) return 0;
            await this.events.publish(
              'booking.no_show_recorded',
              {
                noShowId: id,
                refType: candidate.refType,
                bookingId: candidate.refId,
                tenantId: candidate.tenantId,
                buyerUserId: candidate.userId,
                occurredAt: now.toISOString(),
              },
              client,
            );
            await this.suspendIfDue(client, candidate.tenantId, candidate.userId, rules, now);
            return 1;
          }),
        );
      }
    }
    return recorded;
  }

  /** Forget the strike for a booking (waived, checked in after all, or moved by staff). Runs in the caller's transaction. */
  async voidStrike(
    client: PoolClient,
    tenantId: string,
    refType: BookingRefType,
    refId: string,
    actor: { membershipId: string | null; reason: string },
  ): Promise<void> {
    await withRlsRole(client, SCHEDULING_ROLE, tenantId, async () => {
      const voided = await client.query<{ suspension_id: string | null }>(
        `UPDATE mod_scheduling.no_show
         SET waived_at = now(), waived_by_membership_id = $4, waive_reason = $5
         WHERE tenant_id = $1 AND ref_type = $2 AND ref_id = $3 AND waived_at IS NULL
         RETURNING suspension_id`,
        [tenantId, refType, refId, actor.membershipId, actor.reason],
      );
      const suspensionId = voided.rows[0]?.suspension_id;
      if (!suspensionId) return;
      await client.query(`UPDATE mod_scheduling.booking_suspension SET lifted_at = now() WHERE id = $1 AND lifted_at IS NULL`, [suspensionId]);
      // The other strikes count again toward the next suspension.
      await client.query(`UPDATE mod_scheduling.no_show SET suspension_id = NULL WHERE suspension_id = $1 AND waived_at IS NULL`, [suspensionId]);
    });
  }

  async removeStrike(client: PoolClient, tenantId: string, refType: BookingRefType, refId: string): Promise<void> {
    await this.voidStrike(client, tenantId, refType, refId, { membershipId: null, reason: 'rescheduled' });
    await withRlsRole(client, SCHEDULING_ROLE, tenantId, async () => {
      await client.query(`DELETE FROM mod_scheduling.no_show WHERE tenant_id = $1 AND ref_type = $2 AND ref_id = $3`, [tenantId, refType, refId]);
    });
  }

  async listNoShows(actor: TenantContext): Promise<{ noShows: Record<string, unknown>[] }> {
    if (!STRIKE_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    const rows = await this.pool.query<{
      id: string;
      user_id: string;
      ref_type: string;
      ref_id: string;
      ended_at: Date;
      waived_at: Date | null;
      suspended_until: Date | null;
      display_name: string | null;
      phone_ciphertext: Buffer | null;
      phone_key_id: string | null;
      phone_iv: Buffer | null;
    }>(
      `SELECT n.id, n.user_id, n.ref_type, n.ref_id, n.ended_at, n.waived_at,
              CASE WHEN s.lifted_at IS NULL AND s.ends_at > now() THEN s.ends_at END AS suspended_until,
              COALESCE(u.display_name, (SELECT p.display_name FROM core_profiles.members AS p
                 WHERE p.account_id = n.user_id AND p.who = 'self' ORDER BY p.created_at LIMIT 1)) AS display_name,
              u.phone_ciphertext, u.phone_key_id, u.phone_iv
       FROM mod_scheduling.no_show AS n
       LEFT JOIN core_identity.users AS u ON u.id = n.user_id AND u.anonymized_at IS NULL
       LEFT JOIN mod_scheduling.booking_suspension AS s ON s.id = n.suspension_id
       WHERE n.tenant_id = $1 ORDER BY n.ended_at DESC, n.id LIMIT 200`,
      [actor.tenantId],
    );
    return {
      noShows: rows.rows.map((row) => ({
        id: row.id,
        userId: row.user_id,
        customerName: row.display_name ? maskCustomerName(row.display_name) : null,
        phoneMasked: this.maskedPhone(row),
        refType: row.ref_type,
        bookingId: row.ref_id,
        endedAt: row.ended_at.toISOString(),
        waivedAt: row.waived_at?.toISOString() ?? null,
        suspendedUntil: row.suspended_until?.toISOString() ?? null,
      })),
    };
  }

  private maskedPhone(row: { phone_ciphertext: Buffer | null; phone_key_id: string | null; phone_iv: Buffer | null }): string | null {
    if (!row.phone_ciphertext || !row.phone_key_id || !row.phone_iv) return null;
    return maskPhone(this.encryption.decrypt({ ciphertext: row.phone_ciphertext, keyId: row.phone_key_id, nonce: row.phone_iv }, 'phone'));
  }

  /** Strike only. Returning money, sessions or balance is the booking's own waive action. */
  async waiveNoShow(actor: TenantContext, noShowId: string, reason: string): Promise<{ id: string; waived: true }> {
    if (!STRIKE_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    await this.tenancy.assertOperational(actor.tenantId);
    const rows = await this.pool.query<{ ref_type: BookingRefType; ref_id: string }>(
      `SELECT ref_type, ref_id FROM mod_scheduling.no_show WHERE id = $1 AND tenant_id = $2`,
      [noShowId, actor.tenantId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    await withTransaction(this.pool, async (client) => {
      await this.voidStrike(client, actor.tenantId, row.ref_type, row.ref_id, { membershipId: actor.membershipId, reason });
      await this.audit.append({
        actorType: 'user',
        actorId: actor.userId,
        action: 'scheduling.no_show_waived',
        targetType: 'no_show',
        targetId: noShowId,
        metadata: { reason, tenantId: actor.tenantId, membershipId: actor.membershipId },
        client,
      });
    });
    return { id: noShowId, waived: true };
  }

  private async suspendIfDue(client: PoolClient, tenantId: string, userId: string, rules: BookingRules, now: Date): Promise<void> {
    if (rules.noShowThreshold === null) return;
    const open = await client.query<{ id: string }>(
      `SELECT id FROM mod_scheduling.no_show
       WHERE tenant_id = $1 AND user_id = $2 AND waived_at IS NULL AND suspension_id IS NULL`,
      [tenantId, userId],
    );
    if (open.rows.length < rules.noShowThreshold) return;
    const active = await client.query(
      `SELECT 1 FROM mod_scheduling.booking_suspension
       WHERE tenant_id = $1 AND user_id = $2 AND lifted_at IS NULL AND ends_at > $3`,
      [tenantId, userId, now],
    );
    if ((active.rowCount ?? 0) > 0) return;
    const suspensionId = randomUUID();
    const endsAt = new Date(now.getTime() + rules.suspensionDays * 24 * 60 * 60 * 1000);
    await client.query(
      `INSERT INTO mod_scheduling.booking_suspension (id, tenant_id, user_id, starts_at, ends_at) VALUES ($1, $2, $3, $4, $5)`,
      [suspensionId, tenantId, userId, now, endsAt],
    );
    await client.query(`UPDATE mod_scheduling.no_show SET suspension_id = $1 WHERE id = ANY($2::uuid[])`, [
      suspensionId,
      open.rows.map((row) => row.id),
    ]);
    await this.events.publish(
      'booking.suspended',
      { suspensionId, tenantId, userId, endsAt: endsAt.toISOString(), occurredAt: now.toISOString() },
      client,
    );
  }
}
