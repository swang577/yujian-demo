import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'reviews',
  version: '0.1.0',
  requires: ['community'],
  publishes: ['reviews.review_published', 'reviews.review_removed'],
  subscribes: [],
  provides: {
    reviewTargets: ['coach', 'venue_location'],
  },
});
