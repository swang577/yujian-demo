import { defineModule } from '../../core/kernel/module-manifest';
import { MODULE_VERSION } from '../../core/kernel/kernel.manifest';

export const manifest = defineModule({
  id: 'scheduling',
  version: MODULE_VERSION,
  requires: ['tenancy', 'commerce'],
  publishes: [
    'scheduling.slot_held',
    'scheduling.slot_released',
    'scheduling.slot_confirmed',
    'scheduling.slot_blocked',
    'scheduling.resources_updated',
    'booking.forfeit_waived',
    'booking.no_show_recorded',
    'booking.suspended',
  ],
  subscribes: ['order.paid', 'order.cancelled'],
  provides: { advisorTools: [] },
});
