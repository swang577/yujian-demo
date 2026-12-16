import { defineModule } from '../kernel/module-manifest';
import { MODULE_VERSION } from '../kernel/kernel.manifest';

export const manifest = defineModule({
  id: 'tenancy',
  version: MODULE_VERSION,
  requires: ['kernel', 'identity', 'consent'],
  publishes: [
    'tenant.created',
    'tenant.onboarding_submitted',
    'tenant.verified',
    'tenant.suspended',
    'tenant.staff_invited',
    'tenant.staff_joined',
    'tenant.staff_role_changed',
    'tenancy.staff_invite_accepted',
  ],
  subscribes: ['admin.tenant_verification_completed', 'identity.account_deleted'],
  provides: {},
});
