import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { Env } from '../../core/config/env';
import { ENV } from '../../core/config/tokens';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import type { NotificationCategory } from '../../core/notifications/notifications.policy';
import { NotificationsService } from '../../core/notifications/notifications.service';
import { StringingOrderService } from './stringing.order.service';
import { LINE_TYPE } from './stringing.policy';
import { STRINGING_TEMPLATES } from './stringing.templates';

const JOB_INTERVAL_MS = 10 * 60_000;
const NAME_LIMIT = 20;

@Injectable()
export class StringingConsumers implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(StringingOrderService) private readonly orders: StringingOrderService,
  ) {}

  onModuleInit(): void {
    this.extensions.registerRefundFollowUp({ id: 'stringing.refunds', run: () => this.orders.resumeRefunds() });
    this.extensions.registerNotificationTemplate({ moduleId: 'stringing', templates: () => STRINGING_TEMPLATES });
    this.extensions.registerDataExport({ moduleId: 'stringing', exportForUser: (userId) => this.orders.exportForUser(userId) });
    this.subscribe('order.paid', async (payload, client) => {
      await this.orders.markPaid(client, (payload as { orderId: string }).orderId);
    });
    this.subscribe('order.refunded', async (payload, client) => {
      const { orderId, partial, source, lines } = payload as {
        orderId: string;
        partial: boolean;
        source?: string;
        lines?: { lineType: string; refId: string | null; amountFen: number }[];
      };
      if (!partial) {
        await this.orders.stopForRefund(client, orderId);
        return;
      }
      if (source !== 'admin') return;
      for (const line of lines ?? []) {
        if (line.lineType === LINE_TYPE && line.refId) await this.orders.noteAdminRefund(client, line.refId, line.amountFen);
      }
    });
    this.subscribe('identity.account_deleted', async (payload, client) => {
      await this.orders.forgetAccount(client, (payload as { userId: string }).userId);
    });
    for (const template of STRINGING_TEMPLATES) {
      this.subscribe(template.templateKey, async (payload, client) => {
        await this.notify(client, template.templateKey, template.category as NotificationCategory, payload);
      });
    }
  }

  onApplicationBootstrap(): void {
    if (this.env.APP_ENV === 'test') return;
    this.timer = setInterval(() => {
      // The message only: a failed tick must not put row data in the log.
      void this.orders.sweep().catch(() => process.stderr.write('stringing maintenance job failed\n'));
    }, JOB_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async notify(client: PoolClient, templateKey: string, category: NotificationCategory, payload: unknown): Promise<void> {
    const { stringingOrderId, buyerUserId } = payload as { stringingOrderId: string; buyerUserId: string };
    const found = await client.query<{ status: string; pickup_code: string | null; name: string }>(
      `SELECT j.status, j.pickup_code, l.name FROM mod_stringing.job AS j JOIN core_tenancy.location AS l ON l.id = j.location_id
       WHERE j.id = $1`,
      [stringingOrderId],
    );
    const job = found.rows[0];
    if (!job) return;
    let smsParams: Record<string, string> | undefined;
    if (templateKey === 'stringing.order_ready' || templateKey === 'stringing.collection_overdue') {
      // Already collected or called off: there is no code left to announce.
      if (!job.pickup_code) return;
      smsParams = { pickupCode: job.pickup_code };
    }
    if (templateKey === 'stringing.drop_off_overdue' && job.status !== 'paid') return;
    await this.notifications.deliverWithin(client, {
      ...(smsParams ? { smsParams } : {}),
      userId: buyerUserId,
      templateKey,
      category,
      payload: { stringingOrderId, venueName: [...job.name].slice(0, NAME_LIMIT).join('') },
    });
  }

  private subscribe(event: string, handle: (payload: unknown, client: PoolClient) => Promise<void>): void {
    this.events.subscribe({
      id: `stringing.on-${event}`,
      moduleId: 'stringing',
      event,
      handle: async (payload, _event, client) => handle(payload, client as PoolClient),
    });
  }
}
