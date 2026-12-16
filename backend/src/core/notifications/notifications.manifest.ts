import { defineModule } from '../kernel/module-manifest';
import { MODULE_VERSION } from '../kernel/kernel.manifest';
import { NOTIFICATION_TEMPLATE_KEYS } from './notifications.templates';

export const manifest = defineModule({
  id: 'notifications',
  version: MODULE_VERSION,
  requires: ['kernel', 'identity'],
  publishes: ['notification.sent', 'notification.delivered', 'notification.failed'],
  subscribes: [
    'tenant.staff_invited',
    'sports.waitlist_notified',
    'consent.document_published',
    'consent.recorded',
    'consent.guardian_child_granted',
    'consent.withdrawn',
    'consent.dsr_export_completed',
    'consent.dsr_deletion_completed',
    'identity.account_deleted',
  ],
  provides: { notificationTemplates: NOTIFICATION_TEMPLATE_KEYS },
});
