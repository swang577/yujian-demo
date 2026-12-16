import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'community',
  version: '0.1.0',
  requires: ['identity', 'media'],
  publishes: [
    'community.post_published',
    'community.post_rejected',
    'community.post_removed',
    'community.comment_created',
    'community.report_created',
  ],
  subscribes: ['media.asset_rejected'],
  provides: {},
});
