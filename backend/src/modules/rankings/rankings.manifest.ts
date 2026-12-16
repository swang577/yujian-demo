import { defineModule } from '../../core/kernel/module-manifest';

export const RANKING_TEMPLATE_KEYS = ['rankings.result_recorded', 'rankings.result_corrected'] as const;

export const manifest = defineModule({
  id: 'rankings',
  version: '0.1.0',
  requires: ['events', 'clubs', 'profiles', 'notifications'],
  publishes: ['rankings.match_recorded', 'rankings.match_corrected'],
  // The module consumes its own events to notify players exactly once.
  subscribes: ['identity.account_deleted', 'rankings.match_recorded', 'rankings.match_corrected'],
  provides: { dataExports: ['rankings'], notificationTemplates: [...RANKING_TEMPLATE_KEYS] },
});
