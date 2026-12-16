import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'venue-records',
  version: '0.1.0',
  requires: ['scheduling'],
  publishes: [],
  subscribes: [],
  provides: {},
});
