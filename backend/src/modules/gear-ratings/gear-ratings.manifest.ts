import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'gear-ratings',
  version: '0.1.0',
  requires: ['gear-catalog'],
  publishes: ['gear.ratings_updated'],
  subscribes: ['gear.product_published'],
  provides: {},
});
