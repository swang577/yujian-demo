import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'ai-advisor',
  version: '0.1.0',
  requires: ['gear-catalog'],
  publishes: ['ai_advisor.message_logged'],
  subscribes: ['gear.product_published', 'gear.product_updated'],
  provides: { dataExports: ['ai-advisor'] },
});
