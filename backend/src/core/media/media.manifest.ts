import { defineModule } from '../kernel/module-manifest';
import { MODULE_VERSION } from '../kernel/kernel.manifest';

export const manifest = defineModule({
  id: 'media',
  version: MODULE_VERSION,
  requires: ['kernel', 'identity', 'tenancy'],
  publishes: ['media.asset_created', 'media.asset_ready', 'media.asset_rejected', 'media.asset_deleted'],
  subscribes: ['identity.account_deleted', 'admin.media_reveal_requested'],
  provides: {},
});
