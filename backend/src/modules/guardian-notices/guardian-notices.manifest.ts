import { defineModule } from '../../core/kernel/module-manifest';
import { GUARDIAN_NOTICE_TEMPLATE_KEYS } from './guardian-notices.templates';

export const manifest = defineModule({
  id: 'guardian-notices',
  version: '0.1.0',
  requires: ['classes'],
  publishes: [],
  subscribes: ['attendance.checked_in', 'attendance.missed'],
  provides: { notificationTemplates: GUARDIAN_NOTICE_TEMPLATE_KEYS },
});
