import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'merchant-reports',
  version: '0.1.0',
  requires: ['scheduling'],
  publishes: [],
  subscribes: [
    'order.paid',
    'booking.checked_in',
    'attendance.checked_in',
    'frontdesk.offline_payment_recorded',
    'order.refunded',
    'package.purchased',
    'package.debited',
  ],
  provides: {},
});
