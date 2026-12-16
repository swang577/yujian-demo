import { EMPTY_CAPABILITIES, isModuleEnabled } from '@aiyundong/module-sdk';
import { notFound } from 'next/navigation';
import { NoVenue } from '@/components/no-venue';
import { loadVenue } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { readLocale } from '@/lib/locale';
import { LocationsView } from '@/modules/court-booking/components/locations-view';
import { SetupTabs } from '@/modules/court-booking/components/setup-tabs';
import { cbt } from '@/modules/court-booking/messages';
import { readLocations } from '@/modules/scheduling/lib/server';
import { canWriteStaff } from '@/modules/tenancy/lib/staff';

export const dynamic = 'force-dynamic';

export default async function LocationPage() {
  const caps = await getCapabilities();
  if (!caps.ok || !isModuleEnabled('court-booking', caps.ok ? caps.capabilities : EMPTY_CAPABILITIES)) notFound();
  const locale = await readLocale();
  const loaded = await loadVenue();
  if (!loaded.ok) return <NoVenue locale={locale} reason={loaded.reason} />;
  const { venue } = loaded;
  const t = cbt(locale);
  const res = await readLocations(venue);
  if (!res.data) return <NoVenue locale={locale} reason="unavailable" />;
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{t.setupTitle}</h1>
          <p>{venue.tenantName}</p>
        </div>
      </div>
      <SetupTabs locale={locale} active="/court-booking/setup/location" />
      <LocationsView locale={locale} tenantId={venue.tenantId} canWrite={canWriteStaff(venue.role)} locations={res.data.locations} />
    </>
  );
}
