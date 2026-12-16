import { defineModule } from '../kernel/module-manifest';
import { MODULE_VERSION } from '../kernel/kernel.manifest';

export const manifest = defineModule({
  id: 'identity',
  version: MODULE_VERSION,
  requires: ['kernel', 'consent'],
  publishes: [
    'identity.user_created',
    'identity.login_success',
    'identity.login_failed',
    'identity.session_revoked',
    'identity.user_roles_changed',
    'identity.account_deletion_scheduled',
    'identity.account_deleted',
  ],
  subscribes: ['profiles.member_created', 'tenancy.staff_invite_accepted'],
  provides: { dataExports: ['identity'] },
});
