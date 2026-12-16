import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'front-desk',
  version: '0.1.0',
  requires: ['scheduling'],
  publishes: ['frontdesk.booking_created', 'frontdesk.offline_payment_recorded'],
  subscribes: [],
  provides: {},
});
