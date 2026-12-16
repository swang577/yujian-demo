import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type { Pool, PoolClient } from 'pg';
import type { NotificationTemplateDefinition } from '../kernel/extension-points';
import { ExtensionRegistry } from '../kernel/extension-points';
import type { Env } from '../config/env';
import { ENV, PG_POOL, RESOLVED_MODULES } from '../config/tokens';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import type { DomainEvent } from '../kernel/events/dispatch';
import { EventBus } from '../kernel/events/event-bus';
import { ApiException } from '../kernel/http/api.exception';
import { RateLimiter } from '../kernel/http/rate-limiter';
import { bullConnection } from '../kernel/redis';
import type { RegisteredModule } from '../kernel/registry';
import { withTransaction } from '../kernel/db/tx';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import { NotImplementedError } from '../../ports/not-implemented.error';
import type { PushSender } from '../../ports/push-sender';
import { SmsTemplateNotConfiguredError, type SmsSender } from '../../ports/sms-sender';
import { FIELD_ENCRYPTION, PUSH_SENDER, SMS_SENDER } from '../../ports/tokens';
import { manifest } from './notifications.manifest';
import {
  CATEGORIES,
  decodeCursor,
  defaultPreference,
  deliveryTime,
  encodeCursor,
  eventIsCritical,
  isCategory,
  localizedText,
  lockedDisable,
  nextPushRetryAt,
  normalizePayload,
  pushAllowed,
  renderTemplate,
  smsAllowed,
  assertNotificationTemplates,
  type NotificationCategory,
  type NotificationLocale,
} from './notifications.policy';
import { NOTIFICATION_TEMPLATES } from './notifications.templates';
import { keepScheduled } from '../kernel/jobs/keep-scheduled';

const RETENTION_QUEUE = 'notifications-retention';
const CLAIM_LEASE_MS = 30_000;
// Aliyun rejects long variables.
const SMS_VARIABLE_MAX = 20;

type Sql = Pool | PoolClient;

interface InboxRow {
  id: string;
  category: string;
  title: string;
  body: string;
  deep_link: string | null;
  read_at: Date | null;
  created_at: Date;
}

interface MessageRow extends InboxRow {
  user_id: string;
  template_key: string;
  payload: unknown;
}

export interface InboxItem {
  id: string;
  category: string;
  title: string;
  body: string;
  deepLink: string | null;
  readAt: string | null;
  createdAt: string;
}

interface SendRequest {
  userId: string;
  templateKey: string;
  category: NotificationCategory;
  locale?: NotificationLocale;
  payload?: Record<string, string | number | boolean | null>;
  critical?: boolean;
  channels?: readonly string[];
  now?: Date;
  allowMissing?: boolean;
  /** Variables for the SMS only: kept out of the inbox and push, and erased once sent. */
  smsParams?: Record<string, string>;
  /** What the message is about, so `withdraw` can drop it while still queued. */
  subject?: string;
  /** The message is useless after this: quiet hours do not hold it past it, and it is not sent later. */
  deliverBy?: Date;
  /** The SMS is not held back by the per-user daily limit, only by the hard ceiling and the system total. */
  capExempt?: boolean;
}

interface ClaimedDelivery {
  id: string;
  user_id: string;
  inbox_message_id: string | null;
  channel: 'push' | 'sms' | 'inbox';
  platform: string | null;
  attempt: number;
  expires_at: Date | null;
  sms_params: Record<string, string> | null;
  cap_exempt: boolean;
}

@Injectable()
export class NotificationsService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly connection: ConnectionOptions;
  private templateMap: Map<string, NotificationTemplateDefinition>;
  private clock: () => Date = () => new Date();
  private timer: NodeJS.Timeout | undefined;
  private delivering = false;
  private queue: Queue | undefined;
  private worker: Worker | undefined;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(RESOLVED_MODULES) private readonly modules: readonly RegisteredModule[],
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(FIELD_ENCRYPTION) private readonly encryption: FieldEncryptionPort,
    @Inject(PUSH_SENDER) private readonly push: PushSender,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
  ) {
    this.connection = bullConnection(env.REDIS_URL);
    this.templateMap = new Map(NOTIFICATION_TEMPLATES.map((template) => [template.templateKey, template]));
  }

  onModuleInit(): void {
    this.extensions.registerNotificationTemplate({
      moduleId: 'notifications',
      templates: () => NOTIFICATION_TEMPLATES,
    });
    for (const event of manifest.subscribes) {
      this.events.subscribe({
        id: `notifications.${event}`,
        moduleId: 'notifications',
        event,
        handle: async (payload, domainEvent, client) => {
          await this.consume(domainEvent, payload, client as PoolClient);
        },
      });
    }
  }

  async onApplicationBootstrap(): Promise<void> {
    const templates = this.extensions.listNotificationTemplates().flatMap((provider) =>
      provider.templates().map((template) => {
        if (template.moduleId !== provider.moduleId) {
          throw new Error(`Notification template "${template.templateKey}" module does not match provider "${provider.moduleId}"`);
        }
        return template;
      }),
    );
    assertNotificationTemplates(this.modules, templates);
    const next = new Map<string, NotificationTemplateDefinition>();
    for (const template of templates) {
      if (!isCategory(template.category)) throw new Error(`Invalid notification category "${template.category}"`);
      next.set(template.templateKey, template);
    }
    this.templateMap = next;
    await this.persistTemplates([...next.values()]);
    this.warnMissingSmsTemplates();
    if (this.env.APP_ENV !== 'test') await this.startWorkers();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.worker?.close();
    await this.queue?.close();
  }

  setClock(clock: () => Date): void {
    this.clock = clock;
  }

  async listInbox(userId: string, cursor?: string, limitRaw?: string): Promise<{ items: InboxItem[]; nextCursor: string | null }> {
    await this.limits.hit(`notifications:inbox:${userId}`, 60, 60_000, 'RATE_LIMITED');
    const limit = limitRaw === undefined || limitRaw === '' ? 20 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ApiException(400, 'VALIDATION_FAILED');
    const decoded = cursor ? decodeCursor(cursor) : null;
    if (cursor && !decoded) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await this.pool.query<InboxRow>(
      `SELECT id, category, title, body, deep_link, read_at, created_at
       FROM core_notifications.inbox_message
       WHERE user_id = $1
         AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz OR (created_at = $2::timestamptz AND id < $3::uuid))
       ORDER BY created_at DESC, id DESC
       LIMIT $4`,
      [userId, decoded?.at ?? null, decoded?.id ?? null, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => this.toItem(row)),
      nextCursor: rows.rows.length > limit && last ? encodeCursor(new Date(last.created_at), last.id) : null,
    };
  }

  async markRead(userId: string, messageId: string): Promise<InboxItem> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(messageId)) {
      throw new ApiException(404, 'NOT_FOUND');
    }
    const rows = await this.pool.query<InboxRow>(
      `UPDATE core_notifications.inbox_message
       SET read_at = COALESCE(read_at, now())
       WHERE id = $1 AND user_id = $2
       RETURNING id, category, title, body, deep_link, read_at, created_at`,
      [messageId, userId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    return this.toItem(row);
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const rows = await this.pool.query(
      `UPDATE core_notifications.inbox_message SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`,
      [userId],
    );
    return { updated: rows.rowCount ?? 0 };
  }

  async getPreferences(userId: string): Promise<{
    categories: { category: NotificationCategory; pushEnabled: boolean; smsEnabled: boolean }[];
  }> {
    const rows = await this.pool.query<{ category: NotificationCategory; push_enabled: boolean; sms_enabled: boolean }>(
      `SELECT category, push_enabled, sms_enabled FROM core_notifications.user_preference WHERE user_id = $1`,
      [userId],
    );
    const stored = new Map(rows.rows.map((row) => [row.category, row]));
    return {
      categories: CATEGORIES.map((category) => {
        const row = stored.get(category);
        const defaults = defaultPreference(category);
        // Reminders for these two go by SMS until the user saves it off, so say so.
        const smsDefault = defaults.smsEnabled || category === 'booking' || category === 'class';
        return {
          category,
          pushEnabled: row ? row.push_enabled : defaults.pushEnabled,
          smsEnabled: row ? row.sms_enabled : smsDefault,
        };
      }),
    };
  }

  async putPreferences(
    userId: string,
    categories: { category: NotificationCategory; pushEnabled: boolean; smsEnabled: boolean }[],
  ): Promise<{ categories: { category: NotificationCategory; pushEnabled: boolean; smsEnabled: boolean }[] }> {
    for (const item of categories) {
      if (lockedDisable(item.category, item.pushEnabled, item.smsEnabled)) {
        throw new ApiException(400, 'CATEGORY_NOT_CONFIGURABLE');
      }
    }
    await withTransaction(this.pool, async (client) => {
      for (const item of categories) {
        await client.query(
          `INSERT INTO core_notifications.user_preference (user_id, category, push_enabled, sms_enabled)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, category) DO UPDATE SET
             push_enabled = EXCLUDED.push_enabled,
             sms_enabled = EXCLUDED.sms_enabled,
             updated_at = now()`,
          [userId, item.category, item.pushEnabled, item.smsEnabled],
        );
      }
    });
    return this.getPreferences(userId);
  }

  async putDevice(
    userId: string,
    input: { deviceId: string; platform: 'ios' | 'android'; token: string; appVersion: string },
  ): Promise<{ deviceId: string; platform: string; appVersion: string; lastSeenAt: string }> {
    await this.limits.hit(`notifications:device:${userId}`, 10, 60 * 60 * 1000, 'RATE_LIMITED');
    const rows = await this.pool.query<{ device_id: string; platform: string; app_version: string; last_seen_at: Date }>(
      `INSERT INTO core_notifications.device_token
         (id, user_id, device_id, platform, token, app_version, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (user_id, device_id) DO UPDATE SET
         platform = EXCLUDED.platform,
         token = EXCLUDED.token,
         app_version = EXCLUDED.app_version,
         last_seen_at = now()
       RETURNING device_id, platform, app_version, last_seen_at`,
      [randomUUID(), userId, input.deviceId, input.platform, input.token, input.appVersion],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(500, 'INTERNAL_ERROR');
    return {
      deviceId: row.device_id,
      platform: row.platform,
      appVersion: row.app_version,
      lastSeenAt: new Date(row.last_seen_at).toISOString(),
    };
  }

  async deleteDevice(userId: string, deviceId: string): Promise<void> {
    const rows = await this.pool.query(`DELETE FROM core_notifications.device_token WHERE user_id = $1 AND device_id = $2`, [
      userId,
      deviceId,
    ]);
    if ((rows.rowCount ?? 0) === 0) throw new ApiException(404, 'NOT_FOUND');
  }

  async send(input: SendRequest): Promise<InboxItem> {
    await this.limits.hit('notifications:send', 1000, 60_000, 'RATE_LIMITED');
    const now = input.now ?? this.clock();
    const item = await withTransaction(this.pool, (client) => this.enqueue(client, { ...input, now, allowMissing: false }));
    if (!item) throw new ApiException(404, 'USER_NOT_FOUND');
    await this.processDue(now);
    return item;
  }

  // Same enqueue path as domain-event consumers: inbox, push, and SMS honor category preferences and quiet hours.
  async deliverWithin(db: Sql, input: SendRequest): Promise<InboxItem | null> {
    const now = input.now ?? this.clock();
    return this.enqueue(db, { ...input, now, allowMissing: true });
  }

  /** Drop everything still queued about a subject, e.g. a confirmation held overnight for a booking now cancelled. */
  async withdraw(db: Sql, subject: string): Promise<void> {
    await db.query(
      `UPDATE core_notifications.delivery_log
       SET next_retry_at = NULL, status = 'failed', error_code = 'SUPERSEDED', sms_params = NULL
       WHERE subject = $1 AND next_retry_at IS NOT NULL`,
      [subject],
    );
  }

  async processDue(asOf = this.clock()): Promise<number> {
    let done = 0;
    for (let round = 0; round < 30; round += 1) {
      const found = await this.pool.query<{ id: string }>(
        `SELECT id FROM core_notifications.delivery_log
         WHERE next_retry_at IS NOT NULL AND next_retry_at <= $1 AND channel IN ('push', 'sms')
         ORDER BY next_retry_at ASC, attempt ASC
         LIMIT 20`,
        [asOf],
      );
      if (found.rows.length === 0) break;
      let progressed = 0;
      for (const row of found.rows) {
        if (await this.dispatchDue(row.id, asOf)) progressed += 1;
      }
      if (progressed === 0) break;
      done += progressed;
    }
    return done;
  }

  async purgeInbox(now = this.clock()): Promise<number> {
    const rows = await this.pool.query(
      `DELETE FROM core_notifications.inbox_message WHERE created_at < $1::timestamptz - interval '180 days'`,
      [now],
    );
    return rows.rowCount ?? 0;
  }

  private async consume(event: DomainEvent, payload: unknown, client: PoolClient): Promise<void> {
    const body = isRecord(payload) ? payload : {};
    if (event.name === 'identity.account_deleted') {
      const userId = readString(body.userId);
      if (userId) await this.purgeUser(client, userId);
      return;
    }
    if (event.name === 'consent.recorded' || event.name === 'consent.document_published') return;
    if (event.name === 'tenant.staff_invited') {
      const userId = readString(body.recipientUserId);
      const tenantId = readString(body.tenantId);
      const role = readString(body.role);
      const category = this.templateCategory('tenant.staff_invited');
      if (!userId || !tenantId || !role || !category) return;
      await this.enqueue(client, {
        userId,
        templateKey: 'tenant.staff_invited',
        category,
        payload: { tenantId, role },
        allowMissing: true,
        now: this.clock(),
      });
      return;
    }
    if (event.name === 'sports.waitlist_notified') {
      const sportId = readString(body.sportId);
      const accountIds = readStrings(body.accountIds);
      const category = this.templateCategory('sports.waitlist_notified');
      if (!sportId || !accountIds || !category) return;
      const channels = readStrings(body.channels) ?? undefined;
      for (const userId of accountIds) {
        await this.enqueue(client, {
          userId,
          templateKey: 'sports.waitlist_notified',
          category,
          payload: { sportId },
          channels,
          allowMissing: true,
          now: this.clock(),
        });
      }
      return;
    }
    if (event.name === 'consent.dsr_export_completed' || event.name === 'consent.dsr_deletion_completed') {
      const userId = readString(body.userId);
      const requestId = readString(body.requestId);
      const category = this.templateCategory(event.name);
      if (!userId || !requestId || !category) return;
      await this.enqueue(client, {
        userId,
        templateKey: event.name,
        category,
        payload: { requestId },
        allowMissing: true,
        now: this.clock(),
      });
      return;
    }
    if (event.name === 'consent.guardian_child_granted') {
      const userId = readString(body.guardianUserId);
      const childMemberId = readString(body.childMemberId);
      const category = this.templateCategory('consent.guardian_child_granted');
      if (!userId || !childMemberId || !category) return;
      await this.enqueue(client, {
        userId,
        templateKey: 'consent.guardian_child_granted',
        category,
        payload: { childMemberId },
        allowMissing: true,
        now: this.clock(),
      });
      return;
    }
    if (event.name === 'consent.withdrawn') {
      const userId = readString(body.userId);
      const consentCategory = readString(body.category);
      const category = this.templateCategory('consent.withdrawn');
      if (!userId || !consentCategory || !category) return;
      await this.enqueue(client, {
        userId,
        templateKey: 'consent.withdrawn',
        category,
        payload: { consentCategory },
        allowMissing: true,
        now: this.clock(),
      });
    }
  }

  private templateCategory(templateKey: string): NotificationCategory | null {
    const category = this.templateMap.get(templateKey)?.category;
    return category && isCategory(category) ? category : null;
  }

  private async enqueue(db: Sql, input: SendRequest & { now: Date; allowMissing: boolean }): Promise<InboxItem | null> {
    const template = this.templateMap.get(input.templateKey);
    if (!template || !isCategory(template.category)) throw new ApiException(404, 'TEMPLATE_NOT_FOUND');
    if (template.category !== input.category) throw new ApiException(400, 'VALIDATION_FAILED');
    const active = await this.activeUser(db, input.userId);
    if (!active) {
      if (input.allowMissing) return null;
      throw new ApiException(404, 'USER_NOT_FOUND');
    }
    const params = normalizePayload(input.payload ?? {}, template.paramKeys);
    if (!params) throw new ApiException(400, 'VALIDATION_FAILED');
    const locale = input.locale ?? 'zh-CN';
    const title = renderTemplate(localizedText(locale, template.titleZh, template.titleEn), params);
    const body = renderTemplate(localizedText(locale, template.bodyZh, template.bodyEn), params);
    const deepLink = template.deepLinkSchema ? renderTemplate(template.deepLinkSchema, params) : null;
    const id = randomUUID();
    const critical = eventIsCritical(input.category, input.critical, template.critical);
    await db.query(
      `INSERT INTO core_notifications.inbox_message
         (id, user_id, category, template_key, payload, title, body, deep_link)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
      [id, input.userId, input.category, input.templateKey, JSON.stringify(params), title, body, deepLink],
    );
    await this.events.publish(
      'notification.sent',
      {
        userId: input.userId,
        inboxMessageId: id,
        templateKey: input.templateKey,
        category: input.category,
        occurredAt: input.now.toISOString(),
      },
      db,
    );
    await this.insertLog(db, {
      userId: input.userId,
      inboxMessageId: id,
      channel: 'inbox',
      platform: null,
      status: 'delivered',
      attempt: 1,
      nextRetryAt: null,
      provider: null,
      providerMessageId: null,
      errorCode: null,
    });
    const pref = await this.preference(db, input.userId, input.category);
    const expiresAt = input.deliverBy && input.deliverBy.getTime() > input.now.getTime() ? input.deliverBy : null;
    const when = deliveryTime(input.category, input.now, expiresAt);
    const queued = { subject: input.subject ?? null, expiresAt };
    if (pushAllowed(input.category, pref.pushEnabled, input.channels)) {
      await this.insertLog(db, {
        userId: input.userId,
        inboxMessageId: id,
        channel: 'push',
        platform: null,
        status: 'deferred',
        attempt: 0,
        nextRetryAt: when,
        provider: this.env.PUSH_PROVIDER,
        providerMessageId: null,
        errorCode: null,
        ...queued,
      });
    }
    const wantsSms = smsAllowed({
      category: input.category,
      critical,
      smsEnabled: pref.smsEnabled,
      stored: pref.stored,
      policy: template.sms,
      channels: input.channels,
    });
    if (wantsSms) {
      const phone = await this.phoneOf(db, input.userId);
      if (phone) {
        await this.insertLog(db, {
          userId: input.userId,
          inboxMessageId: id,
          channel: 'sms',
          platform: null,
          status: 'deferred',
          attempt: 0,
          nextRetryAt: when,
          provider: this.env.SMS_PROVIDER,
          providerMessageId: null,
          errorCode: null,
          ...queued,
          smsParams: input.smsParams ?? null,
          capExempt: input.capExempt === true,
        });
      }
    }
    return {
      id,
      category: input.category,
      title,
      body,
      deepLink,
      readAt: null,
      createdAt: input.now.toISOString(),
    };
  }

  private async dispatchDue(id: string, asOf: Date): Promise<boolean> {
    const client = await this.pool.connect();
    let claimed: ClaimedDelivery | undefined;
    try {
      await client.query('BEGIN');
      const rows = await client.query<ClaimedDelivery>(
        `UPDATE core_notifications.delivery_log
         SET next_retry_at = $2
         WHERE id = $1 AND next_retry_at IS NOT NULL AND next_retry_at <= $3
         RETURNING id, user_id, inbox_message_id, channel, platform, attempt, expires_at, sms_params, cap_exempt`,
        [id, new Date(asOf.getTime() + CLAIM_LEASE_MS), asOf],
      );
      claimed = rows.rows[0];
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    if (!claimed) return false;
    await this.performAttempt(claimed, asOf);
    return true;
  }

  private async performAttempt(claimed: ClaimedDelivery, asOf: Date): Promise<void> {
    if (!claimed.inbox_message_id) {
      await this.finishClaim(claimed.id);
      return;
    }
    const message = await this.loadMessage(claimed.inbox_message_id);
    if (!message || !isCategory(message.category)) {
      await this.finishClaim(claimed.id);
      return;
    }
    if (claimed.channel === 'push') {
      const pref = await this.preference(this.pool, message.user_id, message.category);
      if (!pushAllowed(message.category, pref.pushEnabled, undefined)) {
        await this.skipClaim(claimed.id);
        return;
      }
    } else if (claimed.channel === 'sms') {
      const policy = this.templateMap.get(message.template_key)?.sms;
      const locked = message.category === 'payment' || message.category === 'security' || message.category === 'critical';
      if (policy !== 'transactional' && !locked) {
        const pref = await this.preference(this.pool, message.user_id, message.category);
        if (!pref.smsEnabled && (pref.stored || policy !== 'default_on')) {
          await this.skipClaim(claimed.id);
          return;
        }
      }
    }
    if (claimed.expires_at && claimed.expires_at.getTime() <= asOf.getTime()) {
      await this.dropClaim(claimed.id, 'EXPIRED');
      return;
    }
    if (claimed.channel === 'push' || claimed.channel === 'sms') {
      const notBefore = deliveryTime(message.category, asOf, claimed.expires_at);
      if (notBefore.getTime() > asOf.getTime()) {
        await this.requeueClaim(claimed.id, notBefore);
        return;
      }
    }
    if (claimed.channel === 'push') {
      await this.attemptPush(message, claimed, asOf);
      return;
    }
    if (claimed.channel === 'sms') await this.attemptSms(message, claimed, asOf);
  }

  private async attemptPush(message: MessageRow, claimed: ClaimedDelivery, asOf: Date): Promise<void> {
    const attempt = claimed.attempt === 0 ? 1 : claimed.attempt + 1;
    const devices = await this.pool.query<{ platform: string; token: string }>(
      `SELECT platform, token FROM core_notifications.device_token WHERE user_id = $1`,
      [message.user_id],
    );
    const groups = new Map<string, string[]>();
    for (const device of devices.rows) {
      if (!device.token) continue;
      if (claimed.platform && device.platform !== claimed.platform) continue;
      const list = groups.get(device.platform) ?? [];
      list.push(device.token);
      groups.set(device.platform, list);
    }
    if (groups.size === 0) {
      await this.insertLog(this.pool, {
        userId: message.user_id,
        inboxMessageId: message.id,
        channel: 'push',
        platform: claimed.platform,
        status: 'failed',
        attempt,
        nextRetryAt: null,
        provider: this.env.PUSH_PROVIDER,
        providerMessageId: null,
        errorCode: 'NO_DEVICE',
      });
      await this.finishClaim(claimed.id);
      return;
    }
    let notImplemented = false;
    if (!isCategory(message.category)) {
      await this.finishClaim(claimed.id);
      return;
    }
    const category = message.category;
    for (const [platform, tokens] of groups) {
      try {
        const ack = await this.push.send({
          platform,
          tokens,
          title: message.title,
          body: message.body,
          ...(message.deep_link ? { deepLink: message.deep_link } : {}),
        });
        await this.insertLog(this.pool, {
          userId: message.user_id,
          inboxMessageId: message.id,
          channel: 'push',
          platform,
          status: 'delivered',
          attempt,
          nextRetryAt: null,
          provider: this.env.PUSH_PROVIDER,
          providerMessageId: ack.providerMessageId || null,
          errorCode: null,
        });
        await this.events.publish(
          'notification.delivered',
          {
            userId: message.user_id,
            inboxMessageId: message.id,
            channel: 'push',
            occurredAt: asOf.toISOString(),
          },
          this.pool,
        );
      } catch (error) {
        const terminal = error instanceof NotImplementedError;
        const nextRetryAt = terminal ? null : nextPushRetryAt(category, asOf, attempt);
        await this.insertLog(this.pool, {
          userId: message.user_id,
          inboxMessageId: message.id,
          channel: 'push',
          platform,
          status: 'failed',
          attempt,
          nextRetryAt,
          provider: this.env.PUSH_PROVIDER,
          providerMessageId: null,
          errorCode: 'PUSH_PROVIDER_ERROR',
          expiresAt: claimed.expires_at,
        });
        if (nextRetryAt === null) {
          await this.events.publish(
            'notification.failed',
            {
              userId: message.user_id,
              inboxMessageId: message.id,
              channel: 'push',
              errorCode: 'PUSH_PROVIDER_ERROR',
              occurredAt: asOf.toISOString(),
            },
            this.pool,
          );
        }
        if (terminal) notImplemented = true;
      }
    }
    await this.finishClaim(claimed.id);
    if (notImplemented) throw new ApiException(502, 'PUSH_PROVIDER_ERROR');
  }

  private async attemptSms(message: MessageRow, claimed: ClaimedDelivery, asOf: Date): Promise<void> {
    const attempt = claimed.attempt === 0 ? 1 : claimed.attempt + 1;
    const phone = await this.phoneOf(this.pool, message.user_id);
    if (!phone) {
      await this.insertLog(this.pool, {
        userId: message.user_id,
        inboxMessageId: message.id,
        channel: 'sms',
        platform: null,
        status: 'failed',
        attempt,
        nextRetryAt: null,
        provider: this.env.SMS_PROVIDER,
        providerMessageId: null,
        errorCode: 'NO_PHONE',
      });
      await this.finishClaim(claimed.id);
      return;
    }
    const template = this.templateMap.get(message.template_key);
    const overLimit = await this.smsOverLimit(message, claimed.cap_exempt);
    if (overLimit) {
      this.logger.warn(`SMS limit reached: ${overLimit}`);
      await this.dropClaim(claimed.id, overLimit);
      return;
    }
    const params = smsVariables(template?.smsParamKeys, { ...stringRecord(message.payload), ...claimed.sms_params });
    // Taken off the queue before the provider call: a crash here loses one SMS instead of sending it twice.
    // Nothing to take means it was withdrawn, or another worker got it after our lease ran out.
    if (!(await this.takeClaim(claimed.id))) return;
    try {
      const ack = await this.sms.sendMessage({ phone, templateKey: message.template_key, params });
      await this.insertLog(this.pool, {
        userId: message.user_id,
        inboxMessageId: message.id,
        channel: 'sms',
        platform: null,
        status: 'delivered',
        attempt,
        nextRetryAt: null,
        provider: this.env.SMS_PROVIDER,
        providerMessageId: ack.providerMessageId || null,
        errorCode: null,
      });
      if (message.category === 'payment' || message.category === 'security') {
        await this.audit.append({
          actorType: 'system',
          actorId: 'notifications',
          action: 'notification.sms',
          targetType: 'user',
          targetId: message.user_id,
          metadata: { templateKey: message.template_key },
        });
      }
      await this.events.publish(
        'notification.delivered',
        {
          userId: message.user_id,
          inboxMessageId: message.id,
          channel: 'sms',
          occurredAt: asOf.toISOString(),
        },
        this.pool,
      );
    } catch (error) {
      await this.insertLog(this.pool, {
        userId: message.user_id,
        inboxMessageId: message.id,
        channel: 'sms',
        platform: null,
        status: 'failed',
        attempt,
        nextRetryAt: null,
        provider: this.env.SMS_PROVIDER,
        providerMessageId: null,
        errorCode: error instanceof SmsTemplateNotConfiguredError ? 'SMS_TEMPLATE_NOT_CONFIGURED' : 'SMS_PROVIDER_ERROR',
      });
    }
  }

  private async smsOverLimit(message: MessageRow, exempt: boolean): Promise<'SMS_LIMIT_USER' | 'SMS_LIMIT_TOTAL' | null> {
    if (message.category === 'security' || message.category === 'critical') return null;
    const alerts = [...this.templateMap.values()].filter((item) => item.smsQuota === 'merchant_alert').map((item) => item.templateKey);
    const isAlert = alerts.includes(message.template_key);
    const rows = await this.pool.query<{ mine: number; total: number }>(
      `SELECT count(*) FILTER (WHERE l.user_id = $1 AND COALESCE(m.template_key = ANY($2::text[]), false) = $3)::int AS mine,
              count(*)::int AS total
       FROM core_notifications.delivery_log AS l
       LEFT JOIN core_notifications.inbox_message AS m ON m.id = l.inbox_message_id
       WHERE l.channel = 'sms' AND l.status = 'delivered' AND l.created_at > now() - interval '24 hours'`,
      [message.user_id, alerts, isAlert],
    );
    const { mine, total } = rows.rows[0] ?? { mine: 0, total: 0 };
    const userLimit = exempt
      ? this.env.SMS_DAILY_CEILING_PER_USER
      : isAlert
        ? this.env.SMS_DAILY_LIMIT_MERCHANT_ALERT
        : this.env.SMS_DAILY_LIMIT_PER_USER;
    if (mine >= userLimit) return 'SMS_LIMIT_USER';
    return total >= this.env.SMS_DAILY_LIMIT_TOTAL ? 'SMS_LIMIT_TOTAL' : null;
  }

  private async takeClaim(id: string): Promise<boolean> {
    const rows = await this.pool.query(
      `UPDATE core_notifications.delivery_log SET next_retry_at = NULL, sms_params = NULL
       WHERE id = $1 AND next_retry_at IS NOT NULL`,
      [id],
    );
    return (rows.rowCount ?? 0) > 0;
  }

  private async finishClaim(id: string): Promise<void> {
    await this.pool.query(`UPDATE core_notifications.delivery_log SET next_retry_at = NULL, sms_params = NULL WHERE id = $1`, [id]);
  }

  private async requeueClaim(id: string, when: Date): Promise<void> {
    await this.pool.query(`UPDATE core_notifications.delivery_log SET next_retry_at = $2 WHERE id = $1`, [id, when]);
  }

  private async skipClaim(id: string): Promise<void> {
    await this.dropClaim(id, 'SKIPPED');
  }

  private async dropClaim(id: string, errorCode: string): Promise<void> {
    await this.pool.query(
      `UPDATE core_notifications.delivery_log
       SET next_retry_at = NULL, status = 'failed', error_code = $2, sms_params = NULL WHERE id = $1`,
      [id, errorCode],
    );
  }

  private async loadMessage(id: string): Promise<MessageRow | null> {
    const rows = await this.pool.query<MessageRow>(
      `SELECT id, user_id, category, template_key, payload, title, body, deep_link, read_at, created_at
       FROM core_notifications.inbox_message WHERE id = $1`,
      [id],
    );
    return rows.rows[0] ?? null;
  }

  private async preference(
    db: Sql,
    userId: string,
    category: NotificationCategory,
  ): Promise<{ pushEnabled: boolean; smsEnabled: boolean; stored: boolean }> {
    const rows = await db.query<{ push_enabled: boolean; sms_enabled: boolean }>(
      `SELECT push_enabled, sms_enabled FROM core_notifications.user_preference WHERE user_id = $1 AND category = $2`,
      [userId, category],
    );
    const row = rows.rows[0];
    if (!row) return { ...defaultPreference(category), stored: false };
    return { pushEnabled: row.push_enabled, smsEnabled: row.sms_enabled, stored: true };
  }

  private async activeUser(db: Sql, userId: string): Promise<boolean> {
    const rows = await db.query<{ anonymized_at: Date | null }>(
      `SELECT anonymized_at FROM core_identity.users WHERE id = $1`,
      [userId],
    );
    const row = rows.rows[0];
    return Boolean(row && !row.anonymized_at);
  }

  private async phoneOf(db: Sql, userId: string): Promise<string | null> {
    const rows = await db.query<{
      phone_ciphertext: Buffer | null;
      phone_key_id: string | null;
      phone_iv: Buffer | null;
      phone_verified_at: Date | null;
      anonymized_at: Date | null;
    }>(
      `SELECT phone_ciphertext, phone_key_id, phone_iv, phone_verified_at, anonymized_at
       FROM core_identity.users WHERE id = $1`,
      [userId],
    );
    const row = rows.rows[0];
    if (!row || row.anonymized_at || !row.phone_verified_at || !row.phone_ciphertext || !row.phone_key_id || !row.phone_iv) {
      return null;
    }
    return this.encryption.decrypt(
      { ciphertext: row.phone_ciphertext, keyId: row.phone_key_id, nonce: row.phone_iv },
      'phone',
    );
  }

  private async insertLog(
    db: Sql,
    row: {
      userId: string;
      inboxMessageId: string | null;
      channel: 'inbox' | 'push' | 'sms';
      platform: string | null;
      status: 'deferred' | 'delivered' | 'failed';
      attempt: number;
      nextRetryAt: Date | null;
      provider: string | null;
      providerMessageId: string | null;
      errorCode: string | null;
      subject?: string | null;
      expiresAt?: Date | null;
      smsParams?: Record<string, string> | null;
      capExempt?: boolean;
    },
  ): Promise<void> {
    await db.query(
      `INSERT INTO core_notifications.delivery_log
         (id, user_id, inbox_message_id, channel, platform, status, attempt, next_retry_at, provider, provider_message_id, error_code,
          subject, expires_at, sms_params, cap_exempt)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15)`,
      [
        randomUUID(),
        row.userId,
        row.inboxMessageId,
        row.channel,
        row.platform,
        row.status,
        row.attempt,
        row.nextRetryAt,
        row.provider,
        row.providerMessageId,
        row.errorCode,
        row.subject ?? null,
        row.expiresAt ?? null,
        row.smsParams ? JSON.stringify(row.smsParams) : null,
        row.capExempt ?? false,
      ],
    );
  }

  private async purgeUser(db: Sql, userId: string): Promise<void> {
    await db.query(`DELETE FROM core_notifications.delivery_log WHERE user_id = $1`, [userId]);
    await db.query(`DELETE FROM core_notifications.device_token WHERE user_id = $1`, [userId]);
    await db.query(`DELETE FROM core_notifications.user_preference WHERE user_id = $1`, [userId]);
    await db.query(`DELETE FROM core_notifications.inbox_message WHERE user_id = $1`, [userId]);
  }

  private async persistTemplates(templates: readonly NotificationTemplateDefinition[]): Promise<void> {
    for (const template of templates) {
      await this.pool.query(
        `INSERT INTO core_notifications.template
           (id, template_key, module_id, category, title_zh, title_en, body_zh, body_en, deep_link_schema)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (template_key) DO UPDATE SET
           module_id = EXCLUDED.module_id,
           category = EXCLUDED.category,
           title_zh = EXCLUDED.title_zh,
           title_en = EXCLUDED.title_en,
           body_zh = EXCLUDED.body_zh,
           body_en = EXCLUDED.body_en,
           deep_link_schema = EXCLUDED.deep_link_schema`,
        [
          randomUUID(),
          template.templateKey,
          template.moduleId,
          template.category,
          template.titleZh,
          template.titleEn,
          template.bodyZh,
          template.bodyEn,
          template.deepLinkSchema ?? null,
        ],
      );
    }
  }

  private warnMissingSmsTemplates(): void {
    if (this.env.SMS_PROVIDER !== 'aliyun') return;
    const missing = [...this.templateMap.values()]
      .filter((item) => (item.sms || item.critical) && !this.env.ALIYUN_SMS_TEMPLATES[item.templateKey])
      .map((item) => item.templateKey);
    if (missing.length > 0) this.logger.warn(`No Aliyun SMS template, so no SMS, for: ${missing.join(', ')}`);
  }

  private async startWorkers(): Promise<void> {
    this.timer = setInterval(() => {
      // One pass at a time: overlapping passes over a backlog would all read the SMS caps before any send is counted.
      if (this.delivering) return;
      this.delivering = true;
      void this.processDue()
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : 'delivery';
          this.logger.error(message);
        })
        .finally(() => {
          this.delivering = false;
        });
    }, 1000);
    this.timer.unref();
    this.queue = new Queue(RETENTION_QUEUE, { connection: this.connection });
    this.queue.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    await keepScheduled(this.queue, 'notifications-retention-daily', { pattern: '20 3 * * *' }, { name: 'purge', data: {} });
    this.worker = new Worker(
      RETENTION_QUEUE,
      async () => {
        await this.purgeInbox(this.clock());
      },
      { connection: this.connection },
    );
    this.worker.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    this.worker.on('failed', (job) => {
      this.logger.error(job?.id ?? 'retention');
    });
  }

  private toItem(row: InboxRow): InboxItem {
    return {
      id: row.id,
      category: row.category,
      title: row.title,
      body: row.body,
      deepLink: row.deep_link,
      readAt: row.read_at ? new Date(row.read_at).toISOString() : null,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function readStrings(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) return null;
  return value as string[];
}

function smsVariables(keys: readonly string[] | undefined, all: Record<string, string>): Record<string, string> {
  if (!keys) return all;
  return Object.fromEntries(keys.map((key) => [key, Array.from(all[key] ?? '').slice(0, SMS_VARIABLE_MAX).join('')]));
}

function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const params: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') params[key] = item;
    else if (typeof item === 'number' || typeof item === 'boolean') params[key] = String(item);
  }
  return params;
}
