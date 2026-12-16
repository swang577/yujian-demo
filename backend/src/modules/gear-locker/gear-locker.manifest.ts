import { defineModule } from '../../core/kernel/module-manifest';

export const manifest = defineModule({
  id: 'gear-locker',
  version: '0.1.0',
  requires: ['gear-catalog', 'profiles'],
  publishes: ['gear.locker_item_added', 'gear.locker_item_updated', 'gear.locker_item_removed'],
  subscribes: ['order.paid'],
  provides: {
    profileSections: ['gear_locker'],
    dataExports: ['gear_locker'],
  },
});
