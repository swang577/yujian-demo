import { defineModule } from '../../core/kernel/module-manifest';

export const STRINGING_TEMPLATE_KEYS = [
  'stringing.order_paid',
  'stringing.order_ready',
  'stringing.order_cancelled',
  'stringing.drop_off_overdue',
  'stringing.collection_overdue',
  'stringing.redo_opened',
  'stringing.refunded',
] as const;

export const manifest = defineModule({
  id: 'stringing',
  version: '0.1.0',
  // The trunk ids order the migrations. Member card is optional: it is reached through the stored value extension.
  requires: ['tenancy', 'profiles', 'consent', 'commerce', 'notifications'],
  publishes: [
    'stringing.order_paid',
    'stringing.order_received',
    'stringing.order_ready',
    'stringing.order_collected',
    'stringing.order_cancelled',
    'stringing.drop_off_overdue',
    'stringing.collection_overdue',
    'stringing.redo_opened',
    'stringing.refunded',
  ],
  // The module consumes its own events to send notifications exactly once per consumer.
  subscribes: ['order.paid', 'order.refunded', 'identity.account_deleted', ...STRINGING_TEMPLATE_KEYS],
  provides: { checkoutLines: ['stringing'], dataExports: ['stringing'], notificationTemplates: [...STRINGING_TEMPLATE_KEYS] },
});
