import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'classes',
  version: '0.1.0',
  requires: ['coaching'],
  publishes: ['class.session_published', 'class.enrollment_created', 'attendance.checked_in', 'attendance.missed', 'class.leave_recorded', 'class.makeup_enrolled', 'class.makeup_cancelled', 'class.session_cancelled', 'class.session_changed'],
  subscribes: ['tenant.verified'],
  provides: {},
});
