import { LoadFailed, openModulePage } from '@/components/page-gate';
import { pick } from '@/lib/labels';
import { RulesView } from '@/modules/bookings/components/rules-view';
import { LocationPicker } from '@/modules/court-booking/components/location-picker';
import { SetupTabs } from '@/modules/court-booking/components/setup-tabs';
import { pickLocation, readLocations } from '@/modules/scheduling/lib/server';

export const dynamic = 'force-dynamic';

export default async function RulesPage({ searchParams }: { searchParams: Promise<{ loc?: string }> }) {
  const page = await openModulePage('court-booking');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const L = pick(locale);
  const { loc } = await searchParams;
  const locs = (await readLocations(venue)).data?.locations ?? [];
  const location = pickLocation(locs, loc, venue.locationId);
  if (!location) return <LoadFailed locale={locale} status={0} />;

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{L('预约规则', 'Booking rules')}</h1>
          <p>{location.name} · {location.addressLine}</p>
        </div>
      </div>
      <SetupTabs locale={locale} active="/court-booking/setup/rules" loc={location.isPrimary ? undefined : location.id} />
      <LocationPicker locale={locale} base="/court-booking/setup/rules" locations={locs} activeId={location.id} />
      <RulesView key={location.id} locale={locale} role={venue.role} locationId={location.id} />
    </>
  );
}
