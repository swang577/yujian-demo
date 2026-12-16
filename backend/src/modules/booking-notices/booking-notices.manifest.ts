import { defineModule } from '../../core/kernel/module-manifest';
import { BOOKING_NOTICE_TEMPLATES } from './booking-notices.templates';

// The booking modules are not required: whichever is enabled registers a source and publishes its events.
export const manifest = defineModule({
  id: 'booking-notices',
  version: '0.1.0',
  requires: ['identity', 'profiles', 'tenancy', 'notifications'],
  publishes: [],
  subscribes: [
    'booking.confirmed',
    'booking.changed',
    'booking.cancelled',
    'lesson.booked',
    'lesson.changed',
    'lesson.cancelled',
    'class.enrollment_created',
    'class.leave_recorded',
    'class.makeup_enrolled',
    'class.makeup_cancelled',
    'class.session_changed',
    'class.session_cancelled',
    'court_share.joined',
    'court_share.ended',
    'court_transfer.completed',
    'identity.account_deleted',
  ],
  provides: { notificationTemplates: BOOKING_NOTICE_TEMPLATES.map((template) => template.templateKey) },
});
