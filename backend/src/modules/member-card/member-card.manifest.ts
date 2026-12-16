import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'member-card',
  version: '0.1.0',
  requires: ['tenancy'],
  publishes: [],
  subscribes: [],
  provides: {},
});
