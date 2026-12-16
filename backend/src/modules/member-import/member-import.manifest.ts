import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'member-import',
  version: '0.1.0',
  requires: ['packages', 'member-card'],
  publishes: [],
  subscribes: [],
  provides: {},
});
