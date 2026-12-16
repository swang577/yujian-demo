import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'gear-search',
  version: '0.1.0',
  requires: ['gear-catalog'],
  publishes: [],
  subscribes: ['gear.product_published', 'gear.product_updated'],
  provides: {},
});
