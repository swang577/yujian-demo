import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import type { NotificationCategory } from '../../core/notifications/notifications.policy';
import { NotificationsService } from '../../core/notifications/notifications.service';
import { ShopBuyerService } from './shop.buyer.service';
import { ShopFulfilmentService } from './shop.fulfilment.service';
import { SHOP_TEMPLATES } from './shop.templates';

const JOB_INTERVAL_MS = 10 * 60_000;

@Injectable()
export class ShopConsumers implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(ShopBuyerService) private readonly buyers: ShopBuyerService,
    @Inject(ShopFulfilmentService) private readonly fulfilment: ShopFulfilmentService,
  ) {}

  onModuleInit(): void {
    this.extensions.registerRefundFollowUp({ id: 'shop.refunds', run: () => this.fulfilment.resumeRefunds() });
    this.extensions.registerNotificationTemplate({ moduleId: 'shop', templates: () => SHOP_TEMPLATES });
    this.extensions.registerDataExport({ moduleId: 'shop', exportForUser: (userId) => this.buyers.exportForUser(userId) });
    this.subscribe('identity.account_deleted', async (payload, client) => {
      await this.buyers.forgetAccount(client, (payload as { userId: string }).userId);
    });
    this.subscribe('order.paid', async (payload, client) => {
      const { orderId } = payload as { orderId: string };
      const found = await client.query<{ id: string; user_id: string; method: string }>(
        `SELECT id, user_id, method FROM mod_shop.shop_order WHERE order_id = $1 AND kind = 'sale' FOR UPDATE`,
        [orderId],
      );
      const order = found.rows[0];
      if (!order) return;
      await client.query(`UPDATE mod_shop.shop_order SET status = 'paid', updated_at = now() WHERE id = $1 AND status = 'awaiting_payment'`, [
        order.id,
      ]);
      await this.events.publish(
        'shop.order_paid',
        { shopOrderId: order.id, orderId, buyerUserId: order.user_id, method: order.method, occurredAt: new Date().toISOString() },
        client,
      );
    });
    // Commerce has already released the lines; this closes the fulfilment row.
    this.subscribe('order.cancelled', async (payload, client) => {
      await this.fulfilment.closeUnpaid(client, (payload as { orderId: string }).orderId);
    });
    this.subscribe('order.refunded', async (payload, client) => {
      const { orderId, partial } = payload as { orderId: string; partial: boolean };
      if (!partial) await this.fulfilment.stopForRefund(client, orderId);
    });
    for (const template of SHOP_TEMPLATES) {
      this.subscribe(template.templateKey, async (payload, client) => {
        const { buyerUserId, shopOrderId } = payload as { buyerUserId: string; shopOrderId: string };
        let smsParams: Record<string, string> | undefined;
        if (template.templateKey === 'shop.order_ready_for_pickup') {
          const found = await client.query<{ pickup_code: string | null }>(
            `SELECT pickup_code FROM mod_shop.shop_order WHERE id = $1 AND status = 'ready_for_pickup'`,
            [shopOrderId],
          );
          const pickupCode = found.rows[0]?.pickup_code;
          // Already collected or cancelled: there is no code left to announce.
          if (!pickupCode) return;
          smsParams = { pickupCode };
        }
        await this.notifications.deliverWithin(client, {
          ...(smsParams ? { smsParams } : {}),
          userId: buyerUserId,
          templateKey: template.templateKey,
          category: template.category as NotificationCategory,
          payload: { shopOrderId },
        });
      });
    }
  }

  onApplicationBootstrap(): void {
    if (this.env.APP_ENV === 'test') return;
    this.timer = setInterval(() => {
      // The message only: a failed tick must not put row data in the log.
      void this.tick().catch(() => process.stderr.write('shop maintenance job failed\n'));
    }, JOB_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    await this.fulfilment.autoDeliver();
    // Addresses of deleted accounts whose parcels were still on the way at the time.
    await this.buyers.scrubDeletedAccounts(this.pool);
    await this.buyers.purgeQuotes();
  }

  private subscribe(event: string, handle: (payload: unknown, client: PoolClient) => Promise<void>): void {
    this.events.subscribe({
      id: `shop.on-${event}`,
      moduleId: 'shop',
      event,
      handle: async (payload, _event, client) => handle(payload, client as PoolClient),
    });
  }
}
