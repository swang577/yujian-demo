import { defineModule } from '../../core/kernel/module-manifest';

export const SHOP_TEMPLATE_KEYS = [
  'shop.order_paid',
  'shop.order_shipped',
  'shop.order_ready_for_pickup',
  'shop.order_cancelled',
  'shop.return_refunded',
  'shop.return_rejected',
  'shop.exchange_approved',
] as const;

export const manifest = defineModule({
  id: 'shop',
  version: '0.1.0',
  // The trunk ids order the migrations: `mod_shop` grants refer to their schemas.
  requires: ['gear-catalog', 'commerce', 'consent', 'profiles', 'notifications', 'tenancy'],
  publishes: [
    'shop.order_paid',
    'shop.order_shipped',
    'shop.order_ready_for_pickup',
    'shop.order_completed',
    'shop.order_cancelled',
    'shop.return_requested',
    'shop.return_refunded',
    'shop.return_rejected',
    'shop.exchange_approved',
  ],
  // The module consumes its own events to send notifications exactly once per consumer.
  subscribes: [
    'order.paid',
    'order.cancelled',
    'order.refunded',
    'identity.account_deleted',
    'shop.order_paid',
    'shop.order_shipped',
    'shop.order_ready_for_pickup',
    'shop.order_cancelled',
    'shop.return_refunded',
    'shop.return_rejected',
    'shop.exchange_approved',
  ],
  provides: {
    checkoutLines: ['shop_item', 'shop_shipping'],
    dataExports: ['shop'],
    notificationTemplates: [...SHOP_TEMPLATE_KEYS],
  },
});
