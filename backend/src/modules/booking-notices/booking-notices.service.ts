import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { withTransaction } from '../../core/kernel/db/tx';
import { withRlsRole } from '../../core/kernel/db/rls';
import type { DomainEvent } from '../../core/kernel/events/dispatch';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry, type BookingNoticeRefType, type BookingNoticeSubject } from '../../core/kernel/extension-points';
import type { NotificationCategory } from '../../core/notifications/notifications.policy';
import { NotificationsService } from '../../core/notifications/notifications.service';
import { ageYears } from '../../core/profiles/age';
import { manifest } from './booking-notices.manifest';
import { reminderDueAt, whenText } from './booking-notices.policy';
import { BOOKING_NOTICE_TEMPLATES } from './booking-notices.templates';

const SWEEP_INTERVAL_MS = 60_000;
// The furthest a due time moves earlier to stay out of quiet hours.
const QUIET_SHIFT_MS = 12 * 60 * 60 * 1000;
const ADULT_AGE = 18;
const EPOCH = new Date(0);
const RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
const RLS_ROLE = 'mod_booking_notices_rls';
// New-booking texts one customer can cause at one venue in 24 hours; the feed still shows every booking.
const ALERT_SMS_PER_CUSTOMER = 5;

type AlertKind = 'new' | 'changed' | 'cancelled';

interface Plan {
  refType: BookingNoticeRefType;
  idField: 'bookingId' | 'lessonBookingId' | 'enrollmentId';
  templateKey: string;
  alert: AlertKind | null;
  /** The booking must still be live for the message to be true. */
  requiresActive: boolean;
}

const PLANS: Record<string, Plan> = {
  'booking.confirmed': plan('court_booking', 'bookingId', 'notice.booking_confirmed', 'new', true),
  'booking.changed': plan('court_booking', 'bookingId', 'notice.booking_changed', 'changed', true),
  'booking.cancelled': plan('court_booking', 'bookingId', 'notice.booking_cancelled', 'cancelled', false),
  'lesson.booked': plan('lesson_booking', 'lessonBookingId', 'notice.booking_confirmed', 'new', true),
  'lesson.changed': plan('lesson_booking', 'lessonBookingId', 'notice.booking_changed', 'changed', true),
  'lesson.cancelled': plan('lesson_booking', 'lessonBookingId', 'notice.booking_cancelled', 'cancelled', false),
  'class.enrollment_created': plan('class_enrollment', 'enrollmentId', 'notice.class_confirmed', 'new', true),
  'class.leave_recorded': plan('class_enrollment', 'enrollmentId', 'notice.class_leave', null, false),
  'class.makeup_enrolled': plan('class_enrollment', 'enrollmentId', 'notice.class_makeup', null, true),
  'class.makeup_cancelled': plan('class_enrollment', 'enrollmentId', 'notice.class_cancelled', null, false),
  'class.session_changed': plan('class_enrollment', 'enrollmentId', 'notice.class_changed', null, true),
  'class.session_cancelled': plan('class_enrollment', 'enrollmentId', 'notice.class_cancelled', null, false),
};

/** A cancellation or change the venue made: the member must hear of it whatever else they were sent today. */
function venueInitiated(event: DomainEvent): boolean {
  const { reason, changedBy } = event.payload as { reason?: string; changedBy?: string };
  if (event.name === 'class.session_cancelled' || event.name === 'class.session_changed') return true;
  if (event.name === 'booking.changed' || event.name === 'lesson.changed') return changedBy === 'staff';
  if (event.name === 'booking.cancelled' || event.name === 'lesson.cancelled') {
    return reason === 'venue_cancelled' || reason === 'staff_cancelled';
  }
  return false;
}

function plan(
  refType: BookingNoticeRefType,
  idField: Plan['idField'],
  templateKey: string,
  alert: AlertKind | null,
  requiresActive: boolean,
): Plan {
  return { refType, idField, templateKey, alert, requiresActive };
}

@Injectable()
export class BookingNoticesService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(BookingNoticesService.name);
  private timer: NodeJS.Timeout | undefined;
  private sweeping = false;
  private purgedOn = '';

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.extensions.registerNotificationTemplate({ moduleId: manifest.id, templates: () => BOOKING_NOTICE_TEMPLATES });
    for (const event of manifest.subscribes) {
      this.events.subscribe({
        id: `${manifest.id}.${event}`,
        moduleId: manifest.id,
        event,
        handle: async (payload, domainEvent, client) => {
          await this.handle(domainEvent, payload as Record<string, unknown>, client as PoolClient);
        },
      });
    }
  }

  onApplicationBootstrap(): void {
    if (this.env.APP_ENV === 'test') return;
    this.timer = setInterval(() => {
      // The message only: a failed tick must not put row data in the log.
      void this.sendReminders()
        .then(() => this.purge(new Date()))
        .catch(() => this.logger.error('booking reminder sweep failed'));
    }, SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Safe to run at any time, from any number of instances. Returns how many reminders were queued. */
  async sendReminders(now = new Date()): Promise<number> {
    const lead = this.env.BOOKING_REMINDER_LEAD_MINUTES;
    if (lead === 0 || this.sweeping) return 0;
    this.sweeping = true;
    let sent = 0;
    try {
      const horizon = new Date(now.getTime() + lead * 60_000 + QUIET_SHIFT_MS);
      for (const source of this.extensions.bookingNoticeSources()) {
        for (const subject of await source.upcoming(now, horizon)) {
          if (reminderDueAt(subject.startAt, lead) > now) continue;
          try {
            if (await this.remind(subject, now)) sent += 1;
          } catch {
            // One bad row must not starve the rest; the next sweep tries it again.
            this.logger.error(`reminder failed for ${subject.refType} ${subject.refId}`);
          }
        }
      }
    } finally {
      this.sweeping = false;
    }
    return sent;
  }

  /** Once a day: nothing this old can still be repeated or is still worth showing. */
  async purge(now: Date): Promise<void> {
    const day = now.toISOString().slice(0, 10);
    if (day === this.purgedOn) return;
    const cutoff = new Date(now.getTime() - RETENTION_MS);
    await this.pool.query(`DELETE FROM mod_booking_notices.sent_key WHERE created_at < $1 AND starts_at < $1`, [cutoff]);
    await this.pool.query(`DELETE FROM mod_booking_notices.merchant_alert WHERE created_at < $1`, [cutoff]);
    this.purgedOn = day;
  }

  private async remind(subject: BookingNoticeSubject, now: Date): Promise<boolean> {
    return withTransaction(this.pool, async (client) => {
      const userId = await this.recipient(client, subject);
      if (!userId) return false;
      // The list was read before this transaction: the booking may have been cancelled or moved since.
      const current = await this.extensions.bookingNoticeSource(subject.refType)?.find(client, subject.refId);
      if (!current?.active || current.startAt.getTime() !== subject.startAt.getTime()) return false;
      if (!(await this.claim(client, refKey(subject), userId, 'reminder', subject.startAt))) return false;
      // The text names no person: two children in one class are one message to their guardian.
      if (!(await this.claim(client, textKey(subject), userId, 'reminder', subject.startAt))) return false;
      const templateKey = subject.refType === 'class_enrollment' ? 'notice.class_reminder' : 'notice.booking_reminder';
      await this.send(client, userId, templateKey, subject, now);
      return true;
    });
  }

  private async handle(event: DomainEvent, payload: Record<string, unknown>, client: PoolClient): Promise<void> {
    if (event.name === 'identity.account_deleted') {
      await this.forget(client, String(payload.userId));
      return;
    }
    if (event.name.startsWith('court_share.') || event.name === 'court_transfer.completed') {
      await this.shared(client, event.name, payload);
      return;
    }
    const todo = PLANS[event.name];
    const source = todo && this.extensions.bookingNoticeSource(todo.refType);
    if (!todo || !source) return;
    // Session-wide events carry many enrolments; every other event carries one.
    const ids = Array.isArray(payload.enrollmentIds) ? (payload.enrollmentIds as string[]) : [String(payload[todo.idField])];
    for (const refId of ids) {
      const subject = await source.find(client, refId);
      if (!subject || (todo.requiresActive && !subject.active)) continue;
      const changeId = typeof payload.changeId === 'string' ? payload.changeId : null;
      await this.apply(client, event, todo, subject, changeId);
    }
  }

  /** Messages to people other than the one the booking source names. Every account here is an adult who paid. */
  private async shared(client: PoolClient, name: string, payload: Record<string, unknown>): Promise<void> {
    const subject = await this.extensions.bookingNoticeSource('court_booking')?.find(client, String(payload.bookingId));
    if (!subject) return;
    const now = new Date();
    const to: [unknown, string][] = [];
    if (name === 'court_share.joined') to.push([payload.ownerUserId, 'notice.share_joined']);
    if (name === 'court_transfer.completed') {
      to.push([payload.fromUserId, 'notice.transfer_sold'], [payload.toUserId, 'notice.transfer_bought']);
    }
    if (name === 'court_share.ended') {
      if (payload.reason === 'left') to.push([payload.ownerUserId, 'notice.share_left']);
      if (payload.reason === 'not_accepted') to.push([payload.userId, 'notice.share_refunded']);
      if (payload.reason === 'booking_cancelled') {
        to.push([payload.userId, payload.refunded ? 'notice.share_cancelled_refund' : 'notice.share_cancelled']);
      }
    }
    for (const [userId, templateKey] of to) {
      // A time already past gets the in-app record only.
      if (typeof userId === 'string') {
        const channels = subject.startAt <= now ? [] : undefined;
        await this.send(client, userId, templateKey, subject, now, channels, payload.byVenue === true);
      }
    }
  }

  private async apply(
    client: PoolClient,
    event: DomainEvent,
    todo: Plan,
    subject: BookingNoticeSubject,
    changeId: string | null,
  ): Promise<void> {
    const now = new Date();
    const started = subject.startAt <= now;
    // Whatever is still queued about this booking is now out of date.
    await this.notifications.withdraw(client, refKey(subject));
    if (started) {
      // Too late for a text, but a cancellation must still be on record in the app.
      const userId = todo.alert === 'cancelled' || todo.templateKey === 'notice.class_cancelled' ? await this.recipient(client, subject) : null;
      if (userId) await this.send(client, userId, todo.templateKey, subject, now, []);
      return;
    }
    if (todo.alert && (todo.alert === 'new' || subject.refType !== 'class_enrollment')) {
      await this.alertVenue(client, event, todo.alert, quoted(event, subject), now);
    }
    const userId = await this.recipient(client, subject);
    if (!userId) return;
    // A term purchase, or one venue action over many sessions, is one message.
    const group = changeId ?? (event.name === 'class.enrollment_created' ? subject.groupId : null);
    if (group && !(await this.claim(client, `group:${group}`, userId, todo.templateKey, EPOCH))) return;
    const told = quoted(event, subject);
    await this.send(client, userId, todo.templateKey, told, now, undefined, venueInitiated(event));
    const lead = this.env.BOOKING_REMINDER_LEAD_MINUTES;
    // Booked or moved inside the reminder window: the message just sent is the reminder.
    if (subject.active && lead > 0 && reminderDueAt(told.startAt, lead) <= now) {
      await this.claim(client, textKey(told), userId, 'reminder', told.startAt);
      if (told.startAt.getTime() === subject.startAt.getTime()) {
        await this.claim(client, refKey(subject), userId, 'reminder', subject.startAt);
      }
    }
  }

  private async send(
    client: PoolClient,
    userId: string,
    templateKey: string,
    subject: BookingNoticeSubject,
    now: Date,
    channels?: readonly string[],
    capExempt = false,
  ): Promise<void> {
    const template = BOOKING_NOTICE_TEMPLATES.find((item) => item.templateKey === templateKey);
    await this.notifications.deliverWithin(client, {
      userId,
      templateKey,
      category: template?.category as NotificationCategory,
      payload: {
        venueName: subject.locationName,
        itemName: subject.itemName,
        whenText: whenText(subject.startAt),
        refType: subject.refType,
        refId: subject.refId,
      },
      subject: refKey(subject),
      deliverBy: subject.startAt,
      now,
      capExempt,
      ...(channels ? { channels } : {}),
    });
  }

  private async alertVenue(client: PoolClient, event: DomainEvent, kind: AlertKind, subject: BookingNoticeSubject, now: Date): Promise<void> {
    const dedupeKey = kind === 'new' && subject.groupId ? `group:${subject.groupId}` : event.id;
    const inserted = await withRlsRole(client, RLS_ROLE, subject.tenantId, () =>
      client.query(
        `INSERT INTO mod_booking_notices.merchant_alert
           (tenant_id, dedupe_key, kind, ref_type, ref_id, location_name, item_name, starts_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (tenant_id, dedupe_key, kind) DO NOTHING`,
        [subject.tenantId, dedupeKey, kind, subject.refType, subject.refId, subject.locationName, subject.itemName, subject.startAt],
      ),
    );
    // Staff who typed a booking in at the desk do not need a text about it.
    if (kind !== 'new' || !subject.selfService || (inserted.rowCount ?? 0) === 0) return;
    if (!(await this.mayTextVenue(client, subject))) return;
    const managers = await client.query<{ user_id: string }>(
      `SELECT DISTINCT user_id FROM core_tenancy.staff_membership
       WHERE tenant_id = $1 AND status = 'active' AND role IN ('owner', 'manager')`,
      [subject.tenantId],
    );
    for (const manager of managers.rows) {
      await this.notifications.deliverWithin(client, {
        userId: manager.user_id,
        templateKey: 'notice.merchant_new_booking',
        category: 'booking',
        payload: { venueName: subject.locationName, itemName: subject.itemName, whenText: whenText(subject.startAt) },
        deliverBy: subject.startAt,
        now,
      });
    }
  }

  /** Booking and cancelling in a loop must not run up the venue's SMS. */
  private async mayTextVenue(client: PoolClient, subject: BookingNoticeSubject): Promise<boolean> {
    const customer = subject.userId ?? subject.memberId;
    if (!customer) return true;
    const prefix = `alert:${subject.tenantId}:`;
    const recent = await client.query<{ sent: number }>(
      `SELECT count(*)::int AS sent FROM mod_booking_notices.sent_key
       WHERE recipient_user_id = $1 AND kind = 'alert_sms' AND starts_with(dedupe_key, $2)
         AND created_at > now() - interval '24 hours'`,
      [customer, prefix],
    );
    if ((recent.rows[0]?.sent ?? 0) >= ALERT_SMS_PER_CUSTOMER) return false;
    await this.claim(client, `${prefix}${refKey(subject)}`, customer, 'alert_sms', subject.startAt);
    return true;
  }

  /** The buyer, or the household guardian when the attendee or buyer is a child. */
  private async recipient(client: PoolClient, subject: BookingNoticeSubject): Promise<string | null> {
    interface Person {
      account_id: string | null;
      date_of_birth: string;
      guardian_user_id: string;
    }
    const select = `SELECT m.account_id, m.date_of_birth::text AS date_of_birth, h.primary_guardian_account_id AS guardian_user_id
      FROM core_profiles.members AS m JOIN core_profiles.households AS h ON h.id = m.household_id`;
    const isChild = (person: Person) => ageYears(person.date_of_birth) < ADULT_AGE;
    let attendee: Person | undefined;
    if (subject.memberId) {
      attendee = (await client.query<Person>(`${select} WHERE m.id = $1`, [subject.memberId])).rows[0];
      if (attendee && isChild(attendee)) return attendee.guardian_user_id;
    }
    if (!subject.userId) return attendee ? (attendee.account_id ?? attendee.guardian_user_id) : null;
    const buyer = (await client.query<Person>(`${select} WHERE m.account_id = $1`, [subject.userId])).rows.find(isChild);
    return buyer ? buyer.guardian_user_id : subject.userId;
  }

  private async claim(client: PoolClient, key: string, userId: string, kind: string, startsAt: Date): Promise<boolean> {
    const rows = await client.query(
      `INSERT INTO mod_booking_notices.sent_key (dedupe_key, recipient_user_id, kind, starts_at)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING dedupe_key`,
      [key, userId, kind, startsAt],
    );
    return (rows.rowCount ?? 0) > 0;
  }

  private async forget(client: PoolClient, userId: string): Promise<void> {
    await client.query(`DELETE FROM mod_booking_notices.sent_key WHERE recipient_user_id = $1`, [userId]);
    await client.query(`DELETE FROM mod_booking_notices.merchant_alert_read WHERE user_id = $1`, [userId]);
  }
}

/** A term is one purchase: its message and alert quote the first session, whichever event arrives first. */
function quoted(event: DomainEvent, subject: BookingNoticeSubject): BookingNoticeSubject {
  if (event.name !== 'class.enrollment_created' || !subject.groupStartAt) return subject;
  return { ...subject, startAt: subject.groupStartAt };
}

function textKey(subject: BookingNoticeSubject): string {
  return `text:${subject.tenantId}:${subject.locationName}:${subject.itemName}`;
}

function refKey(subject: BookingNoticeSubject): string {
  return `${subject.refType}:${subject.refId}`;
}
