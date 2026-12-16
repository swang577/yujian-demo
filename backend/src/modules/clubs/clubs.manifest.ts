import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'clubs',
  version: '0.1.0',
  // Trunk ids order the migrations: on an empty database `mod_clubs` grants need these schemas first.
  requires: ['tenancy', 'media'],
  publishes: ['clubs.profile_published', 'clubs.profile_hidden'],
  subscribes: ['tenant.suspended'],
  provides: { dataExports: [] },
});
