import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'gear-catalog',
  version: '0.1.0',
  requires: ['sports', 'media'],
  publishes: ['gear.product_published', 'gear.product_updated', 'gear.category_schema_updated'],
  subscribes: [],
  provides: {
    reviewTargets: ['gear_product'],
    linkTargets: ['gear_product'],
    homeTiles: ['gear_featured'],
  },
});
