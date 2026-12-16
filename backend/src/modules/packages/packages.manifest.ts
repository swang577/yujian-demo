import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'packages',
  version: '0.1.0',
  requires: ['classes'],
  publishes: ['package.purchased', 'package.balance_low', 'package.expired', 'package.debited'],
  subscribes: ['order.paid', 'attendance.checked_in', 'lesson.checked_in'],
  provides: { checkoutLines: ['package_purchase'] },
});
