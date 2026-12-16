import { defineModule } from './module-manifest';

export const MODULE_VERSION = '0.1.0';

export function trunkManifest(id: string) {
  return defineModule({
    id,
    version: MODULE_VERSION,
    requires: id === 'kernel' ? [] : ['kernel'],
    publishes: [],
    subscribes: [],
    provides: {},
  });
}

export const kernelManifest = defineModule({
  id: 'kernel',
  version: MODULE_VERSION,
  requires: [],
  publishes: ['kernel.feature_flag_changed', 'kernel.module_registry_updated'],
  subscribes: [],
  provides: {},
});
