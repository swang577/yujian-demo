import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'coaching',
  version: '0.1.0',
  requires: ['scheduling'],
  publishes: ['lesson.booked', 'lesson.cancelled', 'lesson.checked_in', 'lesson.changed'],
  subscribes: ['order.paid', 'order.cancelled'],
  provides: { checkoutLines: ['lesson'] },
});
