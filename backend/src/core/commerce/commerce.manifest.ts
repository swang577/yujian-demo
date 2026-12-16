import { defineModule } from '../kernel/module-manifest';
import { MODULE_VERSION } from '../kernel/kernel.manifest';

export const manifest = defineModule({
  id: 'commerce',
  version: MODULE_VERSION,
  requires: ['kernel', 'identity'],
  publishes: ['order.created', 'order.paid', 'order.cancelled', 'order.refunded'],
  subscribes: [],
  provides: { checkoutLines: ['fixture'] },
});
