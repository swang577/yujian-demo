import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ApiException } from '../../core/kernel/http/api.exception';
import { maskPhone } from '../../core/identity/phone';
import { ageYears } from '../../core/profiles/age';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import type { ModerationProvider } from '../../ports/moderation-provider';
import { FIELD_ENCRYPTION, MODERATION_PROVIDER } from '../../ports/tokens';
import { checkEvent, insertEvent, moderate, publicVenueOf } from './events.create';
import type { AdminQuery, EventInput, EventPatch, ManageQuery } from './events.dto';
import { applyEdit } from './events.edit';
import { cancelEntries, cancelEvent, expireEntries, lockDivisions, lockEvent, promote } from './events.engine';
import { idempotent } from './events.idempotency';
import { loadMembers } from './events.members';
import { EventsSettlement } from './events.settlement';
import { DIVISION_COLUMNS, EVENT_COLUMNS, divisionView, eventView, type DivisionRow, type EventRow } from './events.rows';
import { asPublic, asTenant, withEventsTransaction } from './events.tx';

type Key = string | string[] | undefined;

@Injectable()
export class EventsStaffService {
  private readonly logger = new Logger(EventsStaffService.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(MODERATION_PROVIDER) private readonly moderation: ModerationProvider,
    @Inject(FIELD_ENCRYPTION) private readonly encryption: FieldEncryptionPort,
    @Inject(EventsSettlement) private readonly settlement: EventsSettlement,
  ) {}

  async list(actor: TenantContext, query: ManageQuery) {
    return withEventsTransaction(this.pool, actor.tenantId, async (client) => {
      const found = await client.query<EventRow>(
        `SELECT ${EVENT_COLUMNS} FROM mod_events.event
         WHERE tenant_id = $1
           AND ($2::text IS NULL OR status::text = $2)
           AND ($3::date IS NULL OR starts_at >= ($3::date)::timestamp AT TIME ZONE 'Asia/Shanghai')
           AND ($4::date IS NULL OR starts_at < ($4::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')
         ORDER BY starts_at DESC, id LIMIT 200`,
        [actor.tenantId, query.status ?? null, query.from ?? null, query.to ?? null],
      );
      return { items: await this.views(client, found.rows) };
    });
  }

  async create(actor: TenantContext, key: Key, input: EventInput) {
    this.assertVerified(actor);
    await moderate(this.moderation, [input.title, input.description]);
    const operation = { operation: 'manage_create', input: { tenantId: actor.tenantId, ...input } };
    return idempotent(this.pool, actor.userId, key, operation, async (client) => {
      const times = checkEvent(input, 'club');
      await asPublic(client);
      const venue = await publicVenueOf(client, input.venueId);
      if (!venue || venue.tenant_id !== actor.tenantId) throw new ApiException(404, 'VENUE_NOT_FOUND');
      if (!venue.sports.includes(input.sportId)) throw new ApiException(400, 'VALIDATION_FAILED', 'sport');
      await asTenant(client, actor.tenantId);
      const event = await insertEvent(client, input, times, { tenantId: actor.tenantId, userId: actor.userId, creator: 'club' });
      await this.record(client, 'user', actor.userId, 'events.event_created', event.id);
      return this.view(client, event);
    });
  }

  /** One own event, with what the edit form needs to know. */
  async get(actor: TenantContext, eventId: string) {
    return withEventsTransaction(this.pool, actor.tenantId, async (client) => {
      const found = await client.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM mod_events.event WHERE id = $1`, [eventId]);
      const event = found.rows[0];
      if (!event) throw new ApiException(404, 'EVENT_NOT_FOUND');
      const entries = await client.query(`SELECT 1 FROM mod_events.entry WHERE event_id = $1 LIMIT 1`, [eventId]);
      return { ...(await this.view(client, event)), hasEntries: entries.rows.length > 0 };
    });
  }

  async update(actor: TenantContext, key: Key, eventId: string, patch: EventPatch) {
    this.assertVerified(actor);
    const text = [patch.title ?? '', patch.description ?? ''];
    if (text.some((part) => part.length > 0)) await moderate(this.moderation, text);
    return this.transition(actor, key, 'update', eventId, { patch }, async (client, event) => {
      const { event: saved, moved, grown } = await applyEdit(client, event, patch);
      await promote(client, this.events, saved, grown);
      const live = await client.query(`SELECT 1 FROM mod_events.entry WHERE event_id = $1 AND status <> 'cancelled' LIMIT 1`, [eventId]);
      if (moved && saved.status === 'published' && live.rows.length > 0) {
        await this.events.publish(
          'events.event_changed',
          { eventId, tenantId: actor.tenantId, occurredAt: new Date().toISOString() },
          client,
        );
      }
      await this.record(client, 'user', actor.userId, 'events.event_updated', eventId, {
        fields: Object.keys(patch).filter((name) => name !== 'version'),
      });
      return this.view(client, saved);
    });
  }

  /** Only a draft can disappear: nothing public or personal hangs off it yet. */
  async deleteDraft(actor: TenantContext, key: Key, eventId: string) {
    return this.transition(actor, key, 'delete', eventId, {}, async (client, event) => {
      if (event.status !== 'draft' || event.hidden) throw new ApiException(409, 'EVENT_NOT_EDITABLE');
      await client.query(`DELETE FROM mod_events.event WHERE id = $1`, [eventId]);
      await this.record(client, 'user', actor.userId, 'events.event_deleted', eventId, { title: event.title });
      return { id: eventId, deleted: true };
    });
  }

  async publish(actor: TenantContext, key: Key, eventId: string) {
    this.assertVerified(actor);
    return this.transition(actor, key, 'publish', eventId, {}, async (client, event) => {
      if (event.status === 'published') return this.view(client, event);
      if (event.status !== 'draft' || event.hidden || event.signup_closes_at <= new Date()) {
        throw new ApiException(409, 'EVENT_NOT_EDITABLE');
      }
      const updated = await client.query<EventRow>(
        `UPDATE mod_events.event SET status = 'published', version = version + 1 WHERE id = $1 RETURNING ${EVENT_COLUMNS}`,
        [eventId],
      );
      await this.events.publish(
        'events.event_published',
        { eventId, tenantId: actor.tenantId, occurredAt: new Date().toISOString() },
        client,
      );
      await this.record(client, 'user', actor.userId, 'events.event_published', eventId);
      return this.view(client, updated.rows[0] ?? event);
    });
  }

  async cancel(actor: TenantContext, key: Key, eventId: string, reason: string) {
    const result = await this.transition(actor, key, 'cancel', eventId, { reason }, async (client, event) => {
      if (event.status === 'completed') throw new ApiException(409, 'EVENT_NOT_EDITABLE');
      if (event.status === 'cancelled') return this.view(client, event);
      const cancelled = await cancelEvent(client, this.events, event, reason);
      await this.record(client, 'user', actor.userId, 'events.event_cancelled', eventId, { reason });
      return this.view(client, cancelled);
    });
    await this.settlement.run(eventId);
    return result;
  }

  async complete(actor: TenantContext, key: Key, eventId: string) {
    return this.transition(actor, key, 'complete', eventId, {}, async (client, event) => {
      if (event.status === 'completed') return this.view(client, event);
      if (event.status !== 'published' || event.starts_at > new Date()) throw new ApiException(409, 'EVENT_NOT_EDITABLE');
      // Signup is over: nothing left unanswered may hold a place in a closed event.
      await expireEntries(client, this.events, event, new Date());
      const updated = await client.query<EventRow>(
        `UPDATE mod_events.event SET status = 'completed', version = version + 1 WHERE id = $1 RETURNING ${EVENT_COLUMNS}`,
        [eventId],
      );
      await this.record(client, 'user', actor.userId, 'events.event_completed', eventId);
      return this.view(client, updated.rows[0] ?? event);
    });
  }

  async removeEntry(actor: TenantContext, key: Key, entryId: string, reason: string) {
    const operation = { operation: 'manage_remove', input: { tenantId: actor.tenantId, entryId, reason } };
    let eventId = '';
    const result = await idempotent(this.pool, actor.userId, key, operation, async (client) => {
      await asTenant(client, actor.tenantId);
      const found = await client.query<{ event_id: string; division_id: string }>(
        `SELECT event_id, division_id FROM mod_events.entry WHERE id = $1`,
        [entryId],
      );
      const entry = found.rows[0];
      if (!entry) throw new ApiException(404, 'EVENT_NOT_FOUND');
      const event = await lockEvent(client, entry.event_id, 'SHARE');
      if (!event) throw new ApiException(404, 'EVENT_NOT_FOUND');
      eventId = event.id;
      await lockDivisions(client, event.id, [entry.division_id]);
      const current = await client.query<{ status: string; fee_fen: number; paid: boolean }>(
        `SELECT status, fee_fen, paid_at IS NOT NULL AS paid FROM mod_events.entry WHERE id = $1`,
        [entryId],
      );
      const before = current.rows[0];
      let refundFen = 0;
      if (before?.status !== 'cancelled') {
        if (event.status !== 'published') throw new ApiException(409, 'EVENT_NOT_EDITABLE');
        refundFen = before?.status === 'confirmed' && before.paid ? before.fee_fen : 0;
        await cancelEntries(client, this.events, event, [entryId], 'removed_by_host');
        await promote(client, this.events, event, [entry.division_id]);
        await this.audit.append({
          actorType: 'user',
          actorId: actor.userId,
          action: 'events.entry_removed',
          targetType: 'entry',
          targetId: entryId,
          metadata: { reason },
          client,
        });
      }
      return { entryId, status: 'cancelled' as const, refundFen };
    });
    if (eventId) await this.settlement.run(eventId);
    return result;
  }

  /** Full names, sex, age and a masked guardian phone, for the host club's staff only. */
  async roster(actor: TenantContext, eventId: string) {
    const found = await withEventsTransaction(this.pool, actor.tenantId, async (client) => {
      const event = await client.query(`SELECT 1 FROM mod_events.event WHERE id = $1 AND tenant_id = $2`, [eventId, actor.tenantId]);
      if (event.rows.length === 0) throw new ApiException(404, 'EVENT_NOT_FOUND');
      const entries = await client.query<{
        id: string;
        division_id: string;
        division_name: string;
        status: string;
        source: string;
        expires_at: Date | null;
        queue_position: number | null;
        fee_fen: number;
        paid: boolean;
        refund_status: string;
      }>(
        `SELECT e.id, e.division_id, d.name AS division_name, e.status, r.source, e.expires_at, e.fee_fen,
                e.paid_at IS NOT NULL AS paid, e.refund_status,
                CASE WHEN e.status = 'waitlisted' THEN
                  (rank() OVER (PARTITION BY e.division_id, e.status ORDER BY e.queue_seq))::int END AS queue_position
         FROM mod_events.entry AS e
         JOIN mod_events.division AS d ON d.id = e.division_id
         JOIN mod_events.registration AS r ON r.id = e.registration_id
         WHERE e.event_id = $1 AND e.status <> 'cancelled'
         ORDER BY d.name, e.division_id, e.status, e.queue_seq, e.created_at, e.id`,
        [eventId],
      );
      const players = await client.query<{ entry_id: string; member_id: string | null; position: number; consent: string }>(
        `SELECT p.entry_id, p.member_id, p.position, p.consent FROM mod_events.entry_player AS p
           JOIN mod_events.entry AS e ON e.id = p.entry_id
         WHERE e.event_id = $1 AND p.active ORDER BY p.position`,
        [eventId],
      );
      const members = await loadMembers(
        client,
        players.rows.flatMap((row) => (row.member_id ? [row.member_id] : [])),
      );
      return { entries: entries.rows, players: players.rows, members };
    });
    const phones = await this.maskedPhones([...found.members.values()].map((member) => member.guardianId));
    const person = (memberId: string | null) => {
      const member = found.members.get(memberId ?? '');
      return {
        name: member?.name ?? '',
        sex: member?.sex ?? 'unspecified',
        age: member ? ageYears(member.dateOfBirth) : null,
        guardianPhoneMasked: member ? (phones.get(member.guardianId) ?? null) : null,
      };
    };
    return {
      items: found.entries.map((row) => {
        const players = found.players.filter((player) => player.entry_id === row.id);
        return {
          entryId: row.id,
          divisionId: row.division_id,
          divisionName: row.division_name,
          status: row.status,
          source: row.source,
          expiresAt: row.expires_at?.toISOString() ?? null,
          queuePosition: row.queue_position,
          feeFen: row.fee_fen,
          paymentState: row.fee_fen === 0 ? ('free' as const) : row.paid ? ('paid' as const) : ('unpaid' as const),
          // The first player, repeated at the top level for person entries.
          ...person(players[0]?.member_id ?? null),
          // Staff record results by member id (S5); it never appears outside the host club's roster.
          players: players.map((player) => ({ position: player.position, consent: player.consent, memberId: player.member_id, ...person(player.member_id) })),
        };
      }),
    };
  }

  // ---- Platform --------------------------------------------------------------------------------

  async adminList(query: AdminQuery) {
    const rows = await this.pool.query<EventRow>(
      `SELECT ${EVENT_COLUMNS} FROM mod_events.event
       WHERE ($1::text IS NULL OR title ILIKE '%' || $1 || '%') AND ($2::text IS NULL OR status::text = $2)
       ORDER BY created_at DESC, id LIMIT $3 OFFSET $4`,
      [query.q ? query.q.replace(/[\\%_]/g, (match) => `\\${match}`) : null, query.status ?? null, query.limit, query.offset],
    );
    return {
      items: rows.rows.map((row) => ({
        ...eventView(row),
        tenantId: row.tenant_id,
        creatorUserId: row.creator_user_id,
        hidden: row.hidden,
        cancelReason: row.cancel_reason,
      })),
    };
  }

  async adminReports() {
    const rows = await this.pool.query<{
      id: string;
      event_id: string;
      tenant_id: string;
      title: string;
      reporter_user_id: string;
      reason: string;
      note: string;
      status: string;
      created_at: Date;
    }>(
      `SELECT r.id, r.event_id, r.tenant_id, e.title, r.reporter_user_id, r.reason, r.note, r.status, r.created_at
       FROM mod_events.report AS r JOIN mod_events.event AS e ON e.id = r.event_id
       WHERE r.status = 'open' ORDER BY r.created_at, r.id LIMIT 200`,
    );
    return {
      items: rows.rows.map((row) => ({
        id: row.id,
        eventId: row.event_id,
        tenantId: row.tenant_id,
        eventTitle: row.title,
        reporterUserId: row.reporter_user_id,
        reason: row.reason,
        note: row.note,
        status: row.status,
        createdAt: row.created_at.toISOString(),
      })),
    };
  }

  async adminHide(adminId: string, key: Key, eventId: string, reason: string) {
    const result = await idempotent(this.pool, adminId, key, { operation: 'admin_hide', input: { eventId, reason } }, async (client) => {
      const event = await lockEvent(client, eventId, 'UPDATE');
      if (!event) throw new ApiException(404, 'EVENT_NOT_FOUND');
      if (event.status === 'published' || event.status === 'draft') await cancelEvent(client, this.events, event, reason);
      await client.query(`UPDATE mod_events.event SET hidden = true WHERE id = $1`, [eventId]);
      await client.query(`UPDATE mod_events.report SET status = 'actioned' WHERE event_id = $1 AND status = 'open'`, [eventId]);
      await this.record(client, 'admin', adminId, 'events.event_admin_hidden', eventId, { reason });
      return { id: eventId, hidden: true };
    });
    await this.settlement.run(eventId);
    return result;
  }

  /** The minute job: lapse invitations, offers and holds, complete old events, settle money, purge used keys. Safe to repeat. */
  async closeExpired(now: Date): Promise<void> {
    const due = await this.pool.query<{ id: string }>(
      `SELECT e.id FROM mod_events.event AS e
       WHERE e.status = 'published' AND EXISTS (
         SELECT 1 FROM mod_events.entry AS x WHERE x.event_id = e.id
           AND ((e.signup_closes_at <= $1 AND x.status IN ('waitlisted', 'invited', 'offered'))
             OR (x.status IN ('invited', 'offered') AND x.expires_at <= $1)
             OR (x.status = 'pending_payment' AND x.expires_at <= $1
                 AND (x.order_id IS NULL OR NOT EXISTS (SELECT 1 FROM core_commerce."order" AS o WHERE o.id = x.order_id)))))
       LIMIT 200`,
      [now],
    );
    for (const { id } of due.rows) {
      // One event that cannot be processed must not stop the others or the money below.
      try {
        await withTransaction(this.pool, async (client) => {
          const locked = await client.query<EventRow>(
            `SELECT ${EVENT_COLUMNS} FROM mod_events.event WHERE id = $1 AND status = 'published' FOR UPDATE SKIP LOCKED`,
            [id],
          );
          const event = locked.rows[0];
          if (event) await expireEntries(client, this.events, event, now, { orphans: true });
        });
      } catch (error) {
        this.logger.warn(`event ${id} not expired: ${error instanceof Error ? error.message : 'error'}`);
      }
    }
    await this.pool.query(
      `UPDATE mod_events.event SET status = 'completed', version = version + 1
       WHERE status = 'published' AND ends_at <= $1::timestamptz - interval '14 days'`,
      [now],
    );
    await this.settlement.run();
    await this.pool.query(`DELETE FROM mod_events.idempotency WHERE created_at < $1::timestamptz - interval '24 hours'`, [now]);
  }

  // ---- Internals -------------------------------------------------------------------------------

  private assertVerified(actor: TenantContext): void {
    if (actor.merchantStatus !== 'verified') throw new ApiException(403, 'TENANT_NOT_VERIFIED');
  }

  private async transition<T>(
    actor: TenantContext,
    key: Key,
    name: string,
    eventId: string,
    input: Record<string, unknown>,
    work: (client: PoolClient, event: EventRow) => Promise<T>,
  ): Promise<T> {
    const operation = { operation: `manage_${name}`, input: { tenantId: actor.tenantId, eventId, ...input } };
    return idempotent(this.pool, actor.userId, key, operation, async (client) => {
      await asTenant(client, actor.tenantId);
      const event = await lockEvent(client, eventId, 'UPDATE');
      if (!event) throw new ApiException(404, 'EVENT_NOT_FOUND');
      return work(client, event);
    });
  }

  private async view(client: PoolClient, event: EventRow) {
    const [view] = await this.views(client, [event]);
    if (!view) throw new ApiException(500, 'INTERNAL_ERROR');
    return view;
  }

  private async views(client: PoolClient, events: readonly EventRow[]) {
    const ids = events.map((event) => event.id);
    const divisions = await client.query<DivisionRow>(
      `SELECT ${DIVISION_COLUMNS} FROM mod_events.division WHERE event_id = ANY($1::uuid[]) ORDER BY name, id`,
      [ids],
    );
    const waiting = await client.query<{ division_id: string; n: number }>(
      `SELECT division_id, count(*)::int AS n FROM mod_events.entry
       WHERE event_id = ANY($1::uuid[]) AND status = 'waitlisted' GROUP BY division_id`,
      [ids],
    );
    const counts = new Map(waiting.rows.map((row) => [row.division_id, row.n]));
    return events.map((event) => ({
      ...eventView(event),
      hidden: event.hidden,
      cancelReason: event.cancel_reason,
      version: event.version,
      divisions: divisions.rows.filter((row) => row.event_id === event.id).map((row) => divisionView(row, counts.get(row.id) ?? 0)),
    }));
  }

  private async maskedPhones(userIds: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.pool.query<{ id: string; phone_ciphertext: Buffer; phone_key_id: string; phone_iv: Buffer }>(
      `SELECT id, phone_ciphertext, phone_key_id, phone_iv FROM core_identity.users
       WHERE id = ANY($1::uuid[]) AND anonymized_at IS NULL
         AND phone_ciphertext IS NOT NULL AND phone_key_id IS NOT NULL AND phone_iv IS NOT NULL`,
      [userIds],
    );
    return new Map(
      rows.rows.map((row) => [
        row.id,
        maskPhone(
          this.encryption.decrypt({ ciphertext: row.phone_ciphertext, keyId: row.phone_key_id, nonce: row.phone_iv }, 'phone'),
        ),
      ]),
    );
  }

  private async record(
    client: PoolClient,
    actorType: 'user' | 'admin',
    actorId: string,
    action: string,
    eventId: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.append({ actorType, actorId, action, targetType: 'event', targetId: eventId, metadata, client });
  }
}
