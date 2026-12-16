import { defineModule } from '../kernel/module-manifest';
import { MODULE_VERSION } from '../kernel/kernel.manifest';

export const manifest = defineModule({
  id: 'consent',
  version: MODULE_VERSION,
  requires: ['kernel'],
  publishes: [
    'consent.document_published',
    'consent.recorded',
    'consent.guardian_child_granted',
    'consent.recorded',
    'consent.withdrawn',
    'consent.dsr_export_completed',
    'consent.dsr_deletion_completed',
  ],
  subscribes: ['identity.account_deletion_scheduled', 'identity.account_deleted'],
  provides: { fieldEncryption: ['id_number', 'phone'], dataExports: ['consent'] },
});
