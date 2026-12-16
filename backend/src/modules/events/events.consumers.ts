import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import { NotificationsService } from '../../core/notifications/notifications.service';
import { cancelEntries, cancelEvent, expireEntries, lockDivisions, lockEvent, promote } from './events.engine';
import { refundable } from './events.policy';
import { myEntries, myHostedGames } from './events.queries';
import { EVENT_COLUMNS, type EventRow } from './events.rows';
import { EventsStaffService } from './events.staff.service';
import { EVENT_TEMPLATES } from './events.templates';

const JOB_INTERVAL_MS = 60_000;
const LAPSED = ['INVITE_EXPIRED', 'OFFER_EXPIRED', 'payment_timeout', 'declined', 'partner_withdrew', 'SIGNUP_CLOSED', 'NOT_ELIGIBLE'];

@Injectable()
export class EventsConsumers implements OnModuleInit, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(EventsStaffService) private readonly staff: EventsStaffService,
  ) {}

  onModuleInit(): void {
    this.extensions.registerNotificationTemplate({ moduleId: 'events', templates: () => EVENT_TEMPLATES });
    this.extensions.registerDataExport({ moduleId: 'events', exportForUser: (userId) => this.exportForUser(userId) });
    this.subscribe('identity.account_deleted', async (payload, client) => {
      await this.forgetAccount(client, (payload as { userId: string }).userId);
    });
    this.subscribe('events.entry_confirmed', async (payload, client) => {
      const { userIds, eventId } = payload as { userIds: string[]; eventId: string };
      await this.notify(client, userIds, 'events.signup_confirmed', eventId);
    });
    this.subscribe('events.entry_cancelled', async (payload, client) => {
      const { userIds, eventId, entryId } = payload as { userIds: string[]; eventId: string; entryId: string };
      const found = await client.query<{ cancel_reason: string | null }>(`SELECT cancel_reason FROM mod_events.entry WHERE id = $1`, [
        entryId,
      ]);
      const reason = found.rows[0]?.cancel_reason ?? '';
      if (reason === 'removed_by_host') await this.notify(client, userIds, 'events.entry_removed', eventId);
      // Endings nobody asked for in person: an invitation that ran out or was refused, a partner who left.
      if (LAPSED.includes(reason)) await this.notify(client, userIds, 'events.entry_lapsed', eventId);
    });
    this.subscribe('events.entry_offered', async (payload, client) => {
      const { userIds, eventId } = payload as { userIds: string[]; eventId: string };
      await this.notify(client, userIds, 'events.place_offered', eventId);
    });
    // An order that died unpaid holds nothing; one refunded in full (an admin) ends the places it paid for.
    this.subscribe('order.cancelled', async (payload, client) => {
      await this.endOrderEntries(client, (payload as { orderId: string }).orderId, 'payment_timeout');
    });
    this.subscribe('order.refunded', async (payload, client) => {
      const { orderId, partial } = payload as { orderId: string; partial: boolean };
      if (partial) return;
      await this.endOrderEntries(client, orderId, 'refunded');
      await client.query(`UPDATE mod_events.entry SET refund_status = 'done' WHERE order_id = $1 AND paid_at IS NOT NULL`, [orderId]);
    });
    this.subscribe('events.entry_invited', async (payload, client) => {
      const { userIds, eventId } = payload as { userIds: string[]; eventId: string };
      await this.notify(client, userIds, 'events.invitation_waiting', eventId);
    });
    this.subscribe('events.event_changed', async (payload, client) => {
      const { eventId } = payload as { eventId: string };
      const users = await client.query<{ user_id: string }>(
        `SELECT r.owner_user_id AS user_id FROM mod_events.entry AS e
           JOIN mod_events.registration AS r ON r.id = e.registration_id
         WHERE e.event_id = $1 AND e.status <> 'cancelled'
         UNION
         SELECT p.user_id FROM mod_events.entry AS e
           JOIN mod_events.entry_player AS p ON p.entry_id = e.id
         WHERE e.event_id = $1 AND e.status <> 'cancelled' AND p.user_id IS NOT NULL`,
        [eventId],
      );
      await this.notify(
        client,
        users.rows.map((row) => row.user_id),
        'events.event_changed',
        eventId,
      );
    });
    this.subscribe('clubs.profile_hidden', async (payload, client) => {
      await this.closeSignups(client, (payload as { tenantId: string }).tenantId);
    });
    this.subscribe('events.event_cancelled', async (payload, client) => {
      const { eventId } = payload as { eventId: string };
      const users = await client.query<{ user_id: string }>(
        `SELECT r.owner_user_id AS user_id FROM mod_events.entry AS e
           JOIN mod_events.registration AS r ON r.id = e.registration_id
         WHERE e.event_id = $1 AND e.cancel_reason = 'event_cancelled'
         UNION
         SELECT p.user_id FROM mod_events.entry AS e
           JOIN mod_events.entry_player AS p ON p.entry_id = e.id
         WHERE e.event_id = $1 AND e.cancel_reason = 'event_cancelled' AND p.user_id IS NOT NULL`,
        [eventId],
      );
      await this.notify(
        client,
        users.rows.map((row) => row.user_id),
        'events.event_cancelled',
        eventId,
      );
    });
  }

  onApplicationBootstrap(): void {
    if (this.env.APP_ENV === 'test') return;
    this.timer = setInterval(() => {
      // The message only: a failed tick must not put row data in the log.
      void this.staff.closeExpired(new Date()).catch(() => process.stderr.write('events expiry job failed\n'));
    }, JOB_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private subscribe(event: string, handle: (payload: unknown, client: PoolClient) => Promise<void>): void {
    this.events.subscribe({
      id: `events.on-${event}`,
      moduleId: 'events',
      event,
      handle: async (payload, _event, client) => handle(payload, client as PoolClient),
    });
  }

  private async notify(client: PoolClient, userIds: readonly string[], templateKey: string, eventId: string): Promise<void> {
    for (const userId of userIds) {
      await this.notifications.deliverWithin(client, { userId, templateKey, category: 'booking', payload: { eventId } });
    }
  }

  /** Cancels whatever still stands on an order that no longer pays for it. No refund is requested from here. */
  private async endOrderEntries(client: PoolClient, orderId: string, reason: 'payment_timeout' | 'refunded'): Promise<void> {
    const live = await client.query<{ id: string; event_id: string; division_id: string }>(
      `SELECT id, event_id, division_id FROM mod_events.entry WHERE order_id = $1 AND status <> 'cancelled' ORDER BY event_id, id`,
      [orderId],
    );
    for (const eventId of new Set(live.rows.map((row) => row.event_id))) {
      const own = live.rows.filter((row) => row.event_id === eventId);
      const event = await lockEvent(client, eventId, 'SHARE');
      if (!event) continue;
      const divisionIds = [...new Set(own.map((row) => row.division_id))];
      await lockDivisions(client, eventId, divisionIds);
      await cancelEntries(client, this.events, event, own.map((row) => row.id), reason, { refund: false });
      await promote(client, this.events, event, divisionIds);
    }
  }

  /**
   * A club that left the directory takes no more signups. Confirmed places stay; the waitlist and open invitations
   * lapse. Staff can reopen an event by moving its signup close once the club is listed again.
   */
  private async closeSignups(client: PoolClient, tenantId: string): Promise<void> {
    // The message may arrive late: a club that is listed again is left alone.
    const hidden = await client.query(`SELECT 1 FROM mod_clubs.club_profile WHERE tenant_id = $1 AND status = 'hidden'`, [tenantId]);
    if (hidden.rows.length === 0) return;
    const open = await client.query<{ id: string }>(
      `SELECT id FROM mod_events.event
       WHERE tenant_id = $1 AND status = 'published' AND signup_closes_at > now() AND starts_at > now() ORDER BY id`,
      [tenantId],
    );
    for (const { id } of open.rows) {
      const event = await lockEvent(client, id, 'UPDATE');
      if (event?.status !== 'published') continue;
      const closed = await client.query<EventRow>(
        `UPDATE mod_events.event
         SET signup_closes_at = now(), signup_opens_at = least(signup_opens_at, now() - interval '1 second'), version = version + 1
         WHERE id = $1 RETURNING ${EVENT_COLUMNS}`,
        [id],
      );
      if (closed.rows[0]) await expireEntries(client, this.events, closed.rows[0], closed.rows[0].signup_closes_at);
    }
  }

  /** Account deletion: cancel the user's upcoming games and entries, then detach the account from player rows. */
  private async forgetAccount(client: PoolClient, userId: string): Promise<void> {
    const hosted = await client.query<{ id: string }>(
      `SELECT id FROM mod_events.event
       WHERE creator_user_id = $1 AND creator_type = 'player' AND status = 'published' AND starts_at > now() ORDER BY id`,
      [userId],
    );
    for (const { id } of hosted.rows) {
      const event = await lockEvent(client, id, 'UPDATE');
      if (event) await cancelEvent(client, this.events, event, 'account_deleted');
    }
    // The account's own entries, and those of the children it is guardian of: a child can be in someone else's
    // registration (a partner code, a club invitation) under the child's own account.
    const live = await client.query<{ id: string; event_id: string; division_id: string; created_at: Date }>(
      `SELECT DISTINCT e.id, e.event_id, e.division_id, e.created_at FROM mod_events.entry AS e
         JOIN mod_events.registration AS r ON r.id = e.registration_id
         JOIN mod_events.entry_player AS p ON p.entry_id = e.id
         JOIN mod_events.event AS ev ON ev.id = e.event_id
         LEFT JOIN core_profiles.members AS m ON m.id = p.member_id
         LEFT JOIN core_profiles.households AS h ON h.id = m.household_id
       WHERE (r.owner_user_id = $1 OR p.user_id = $1
              OR (h.primary_guardian_account_id = $1
                  AND (m.account_id IS NULL OR m.date_of_birth > current_date - interval '18 years')))
         AND e.status <> 'cancelled' AND ev.status = 'published' AND ev.starts_at > now()
       ORDER BY e.event_id, e.id`,
      [userId],
    );
    for (const eventId of new Set(live.rows.map((row) => row.event_id))) {
      const own = live.rows.filter((row) => row.event_id === eventId);
      const event = await lockEvent(client, eventId, 'SHARE');
      if (!event) continue;
      const divisionIds = own.map((row) => row.division_id);
      await lockDivisions(client, eventId, [...new Set(divisionIds)]);
      // The refund cutoff applies to a deleted account like to any other cancel. The minute job sends the money.
      for (const owed of [true, false]) {
        const ids = own.filter((row) => refundable(event, row.created_at) === owed).map((row) => row.id);
        await cancelEntries(client, this.events, event, ids, 'account_deleted', { refund: owed });
      }
      await promote(client, this.events, event, divisionIds);
    }
    await client.query(`UPDATE mod_events.entry_player SET user_id = NULL WHERE user_id = $1`, [userId]);
  }

  private async exportForUser(userId: string): Promise<Record<string, unknown>> {
    const reports = await this.pool.query(
      `SELECT event_id AS "eventId", reason, note, status, created_at AS "createdAt"
       FROM mod_events.report WHERE reporter_user_id = $1 ORDER BY created_at`,
      [userId],
    );
    return {
      entries: await myEntries(this.pool, userId, {}),
      hostedGames: [...(await myHostedGames(this.pool, userId, 'upcoming')), ...(await myHostedGames(this.pool, userId, 'past'))],
      reports: reports.rows,
    };
  }
}
