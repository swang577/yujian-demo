import { defineModule } from '../../core/kernel/module-manifest';
import { MODULE_VERSION } from '../../core/kernel/kernel.manifest';

export const templateManifest = defineModule({
  id: 'template',
  version: MODULE_VERSION,
  requires: ['kernel'],
  publishes: ['template.pinged'],
  subscribes: ['template.pinged'],
  provides: { homeTiles: ['template_ping'] },
  excludeFromAll: true,
});
