import { defineModule } from '../kernel/module-manifest';
import { MODULE_VERSION } from '../kernel/kernel.manifest';

export const manifest = defineModule({
  id: 'admin',
  version: MODULE_VERSION,
  requires: ['kernel', 'identity', 'tenancy', 'media'],
  publishes: [
    'admin.tenant_verification_completed',
    'admin.media_reveal_requested',
    'admin.pii_revealed',
    'admin.feature_flag_changed',
  ],
  subscribes: ['tenant.onboarding_submitted'],
  provides: {},
});
