import { defineModule } from '../../core/kernel/module-manifest';

export const EVENT_TEMPLATE_KEYS = [
  'events.signup_confirmed',
  'events.event_cancelled',
  'events.entry_removed',
  'events.invitation_waiting',
  'events.place_offered',
  'events.event_changed',
  'events.entry_lapsed',
] as const;

export const manifest = defineModule({
  id: 'events',
  version: '0.1.0',
  // The trunk ids order the migrations: `mod_events` grants refer to their schemas.
  requires: ['clubs', 'profiles', 'consent', 'notifications', 'commerce'],
  publishes: [
    'events.event_published',
    'events.event_cancelled',
    'events.event_changed',
    'events.entry_confirmed',
    'events.entry_cancelled',
    'events.entry_invited',
    'events.entry_offered',
  ],
  // The module consumes its own events to send notifications exactly once per consumer.
  subscribes: [
    'identity.account_deleted',
    'clubs.profile_hidden',
    'events.entry_confirmed',
    'events.entry_cancelled',
    'events.entry_invited',
    'events.event_cancelled',
    'events.event_changed',
    'events.entry_offered',
    'order.cancelled',
    'order.refunded',
  ],
  provides: { checkoutLines: ['event_entry'], dataExports: ['events'], notificationTemplates: [...EVENT_TEMPLATE_KEYS] },
});
