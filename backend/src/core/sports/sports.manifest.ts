import { defineModule } from '../kernel/module-manifest';
import { MODULE_VERSION } from '../kernel/kernel.manifest';

export const manifest = defineModule({
  id: 'sports',
  version: MODULE_VERSION,
  requires: ['kernel'],
  publishes: [
    'sports.schema_updated',
    'sports.open_status_changed',
    'sports.notify_requested',
    'sports.waitlist_notified',
  ],
  subscribes: [],
  provides: { capabilitiesContributors: ['sports'] },
});
