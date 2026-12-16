import { manifest as adminManifest } from '../admin/admin.manifest';
import { manifest as commerceManifest } from '../commerce/commerce.manifest';
import { manifest as consentManifest } from '../consent/consent.manifest';
import { manifest as identityManifest } from '../identity/identity.manifest';
import { manifest as mediaManifest } from '../media/media.manifest';
import { manifest as notificationsManifest } from '../notifications/notifications.manifest';
import { manifest as profilesManifest } from '../profiles/profiles.manifest';
import { manifest as sportsManifest } from '../sports/sports.manifest';
import { manifest as tenancyManifest } from '../tenancy/tenancy.manifest';
import { manifest as classesManifest } from '../../modules/classes/classes.manifest';
import { manifest as clubsManifest } from '../../modules/clubs/clubs.manifest';
import { manifest as eventsManifest } from '../../modules/events/events.manifest';
import { manifest as bookingNoticesManifest } from '../../modules/booking-notices/booking-notices.manifest';
import { manifest as guardianNoticesManifest } from '../../modules/guardian-notices/guardian-notices.manifest';
import { manifest as gearCatalogManifest } from '../../modules/gear-catalog/gear-catalog.manifest';
import { manifest as gearLockerManifest } from '../../modules/gear-locker/gear-locker.manifest';
import { manifest as communityManifest } from '../../modules/community/community.manifest';
import { manifest as aiAdvisorManifest } from '../../modules/ai-advisor/ai-advisor.manifest';
import { manifest as reviewsManifest } from '../../modules/reviews/reviews.manifest';
import { manifest as gearSearchManifest } from '../../modules/gear-search/gear-search.manifest';
import { manifest as gearRatingsManifest } from '../../modules/gear-ratings/gear-ratings.manifest';
import { manifest as merchantReportsManifest } from '../../modules/merchant-reports/merchant-reports.manifest';
import { manifest as packagesManifest } from '../../modules/packages/packages.manifest';
import { manifest as coachingManifest } from '../../modules/coaching/coaching.manifest';
import { manifest as memberCardManifest } from '../../modules/member-card/member-card.manifest';
import { manifest as courtBookingManifest } from '../../modules/court-booking/court-booking.manifest';
import { manifest as frontDeskManifest } from '../../modules/front-desk/front-desk.manifest';
import { manifest as schedulingManifest } from '../../modules/scheduling/scheduling.manifest';
import { manifest as rankingsManifest } from '../../modules/rankings/rankings.manifest';
import { manifest as shopManifest } from '../../modules/shop/shop.manifest';
import { manifest as stringingManifest } from '../../modules/stringing/stringing.manifest';
import { manifest as feedbackManifest } from '../../modules/feedback/feedback.manifest';
import { manifest as memberImportManifest } from '../../modules/member-import/member-import.manifest';
import { manifest as venueRecordsManifest } from '../../modules/venue-records/venue-records.manifest';
import { templateManifest } from '../../modules/_template/template.manifest';
import { kernelManifest } from './kernel.manifest';
import type { RegisteredModule } from './registry';

export type ModuleDefinition = RegisteredModule;

export const moduleDefinitions: readonly ModuleDefinition[] = [
  { manifest: kernelManifest, folder: 'src/core/kernel', kind: 'trunk' },
  { manifest: identityManifest, folder: 'src/core/identity', kind: 'trunk' },
  { manifest: consentManifest, folder: 'src/core/consent', kind: 'trunk' },
  { manifest: profilesManifest, folder: 'src/core/profiles', kind: 'trunk' },
  { manifest: sportsManifest, folder: 'src/core/sports', kind: 'trunk' },
  { manifest: tenancyManifest, folder: 'src/core/tenancy', kind: 'trunk' },
  { manifest: mediaManifest, folder: 'src/core/media', kind: 'trunk' },
  { manifest: notificationsManifest, folder: 'src/core/notifications', kind: 'trunk' },
  { manifest: commerceManifest, folder: 'src/core/commerce', kind: 'trunk' },
  { manifest: adminManifest, folder: 'src/core/admin', kind: 'trunk' },
  { manifest: schedulingManifest, folder: 'src/modules/scheduling', kind: 'addon' },
  { manifest: memberCardManifest, folder: 'src/modules/member-card', kind: 'addon' },
  { manifest: courtBookingManifest, folder: 'src/modules/court-booking', kind: 'addon' },
  { manifest: frontDeskManifest, folder: 'src/modules/front-desk', kind: 'addon' },
  { manifest: coachingManifest, folder: 'src/modules/coaching', kind: 'addon' },
  { manifest: classesManifest, folder: 'src/modules/classes', kind: 'addon' },
  { manifest: bookingNoticesManifest, folder: 'src/modules/booking-notices', kind: 'addon' },
  { manifest: guardianNoticesManifest, folder: 'src/modules/guardian-notices', kind: 'addon' },
  { manifest: packagesManifest, folder: 'src/modules/packages', kind: 'addon' },
  { manifest: merchantReportsManifest, folder: 'src/modules/merchant-reports', kind: 'addon' },
  { manifest: gearCatalogManifest, folder: 'src/modules/gear-catalog', kind: 'addon' },
  { manifest: gearRatingsManifest, folder: 'src/modules/gear-ratings', kind: 'addon' },
  { manifest: gearLockerManifest, folder: 'src/modules/gear-locker', kind: 'addon' },
  { manifest: gearSearchManifest, folder: 'src/modules/gear-search', kind: 'addon' },
  { manifest: communityManifest, folder: 'src/modules/community', kind: 'addon' },
  { manifest: reviewsManifest, folder: 'src/modules/reviews', kind: 'addon' },
  { manifest: aiAdvisorManifest, folder: 'src/modules/ai-advisor', kind: 'addon' },
  { manifest: clubsManifest, folder: 'src/modules/clubs', kind: 'addon' },
  { manifest: eventsManifest, folder: 'src/modules/events', kind: 'addon' },
  { manifest: rankingsManifest, folder: 'src/modules/rankings', kind: 'addon' },
  { manifest: shopManifest, folder: 'src/modules/shop', kind: 'addon' },
  { manifest: stringingManifest, folder: 'src/modules/stringing', kind: 'addon' },
  { manifest: memberImportManifest, folder: 'src/modules/member-import', kind: 'addon' },
  { manifest: venueRecordsManifest, folder: 'src/modules/venue-records', kind: 'addon' },
  { manifest: feedbackManifest, folder: 'src/modules/feedback', kind: 'addon' },
  { manifest: templateManifest, folder: 'src/modules/_template', kind: 'addon' },
];
