import { defineModule } from '../../core/kernel/module-manifest';
import { MODULE_VERSION } from '../../core/kernel/kernel.manifest';

export const manifest = defineModule({
  id: 'court-booking',
  version: MODULE_VERSION,
  requires: ['scheduling'],
  publishes: [
    'booking.confirmed',
    'booking.cancelled',
    'booking.checked_in',
    'booking.changed',
    'court_share.joined',
    'court_share.ended',
    'court_share.money_due',
    'court_transfer.completed',
  ],
  subscribes: ['order.paid', 'order.cancelled', 'order.refunded', 'court_share.money_due', 'identity.account_deleted'],
  provides: { checkoutLines: ['court_booking', 'court_share', 'court_transfer'], advisorTools: ['checkCourtAvailability'] },
});
