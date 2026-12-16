import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'feedback',
  version: '0.1.0',
  requires: ['identity'],
  publishes: [],
  subscribes: [],
  provides: { dataExports: ['feedback'] },
});
