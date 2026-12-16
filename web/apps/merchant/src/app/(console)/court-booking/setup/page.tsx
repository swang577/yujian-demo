import { EMPTY_CAPABILITIES, isModuleEnabled } from '@aiyundong/module-sdk';
import { notFound } from 'next/navigation';
import { NoVenue } from '@/components/no-venue';
import { loadVenue, readJson, todayLocal } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { readLocale } from '@/lib/locale';
import { LocationPicker } from '@/modules/court-booking/components/location-picker';
import { PricingForm } from '@/modules/court-booking/components/pricing-form';
import { SetupTabs } from '@/modules/court-booking/components/setup-tabs';
import { pricingProbeDates } from '@/modules/court-booking/lib/dates';
import { inferPricing, pickCourtSlots } from '@/modules/court-booking/lib/infer-pricing';
import type { GridDto } from '@/modules/court-booking/lib/types';
import { cbt } from '@/modules/court-booking/messages';
import { pickLocation, readLocations } from '@/modules/scheduling/lib/server';
import { toMinutes } from '@/lib/shanghai';
import { canWriteStaff } from '@/modules/tenancy/lib/staff';

export const dynamic = 'force-dynamic';

export default async function PricingPage({ searchParams }: { searchParams: Promise<{ loc?: string }> }) {
  const caps = await getCapabilities();
  if (!caps.ok || !isModuleEnabled('court-booking', caps.ok ? caps.capabilities : EMPTY_CAPABILITIES)) notFound();
  const locale = await readLocale();
  const loaded = await loadVenue();
  if (!loaded.ok) return <NoVenue locale={locale} reason={loaded.reason} />;
  const { venue } = loaded;
  const t = cbt(locale);
  const { loc } = await searchParams;
  const today = todayLocal();
  const locs = (await readLocations(venue)).data?.locations ?? [];
  const location = pickLocation(locs, loc, venue.locationId);
  if (!location) return <NoVenue locale={locale} reason="unavailable" />;
  const probe = pricingProbeDates(today);
  const grid = await readJson<GridDto>(`/v1/court-booking/venues/${location.id}/grid?date=${probe.weekday}`, venue);
  const inferred = inferPricing(grid);
  const hours = [...new Set(pickCourtSlots(grid).map((s) => toMinutes(s.displayLocal.start)))].sort((a, b) => a - b);

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{t.setupTitle}</h1>
          <p>{location.name} · {location.addressLine}</p>
        </div>
      </div>
      <SetupTabs locale={locale} active="/court-booking/setup" loc={location.isPrimary ? undefined : location.id} />
      <LocationPicker locale={locale} base="/court-booking/setup" locations={locs} activeId={location.id} />
      <div className={`notice ${inferred.form.base ? 'notice-info' : 'notice-warn'}`} role="status" style={{ marginBottom: 14 }}>
        {inferred.form.base ? t.priceInferred : t.priceNoInfer}
      </div>
      <PricingForm
        key={location.id}
        locale={locale}
        canWrite={canWriteStaff(venue.role)}
        locationId={location.id}
        today={today}
        initial={inferred.form}
        hours={hours}
      />
    </>
  );
}
