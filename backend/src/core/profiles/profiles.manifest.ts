import { defineModule } from '../kernel/module-manifest';
import { MODULE_VERSION } from '../kernel/kernel.manifest';

export const manifest = defineModule({
  id: 'profiles',
  version: MODULE_VERSION,
  requires: ['consent', 'sports'],
  publishes: [
    'profiles.member_created',
    'profiles.member_activated',
    'profiles.body_fact_updated',
    'profiles.sport_profile_updated',
    'profiles.coach_grant_created',
    'profiles.coach_grant_revoked',
  ],
  subscribes: ['consent.guardian_child_granted', 'sports.schema_updated'],
  provides: { profileSections: ['body', 'sport_mod', 'coach_access'], dataExports: ['profiles'] },
});
