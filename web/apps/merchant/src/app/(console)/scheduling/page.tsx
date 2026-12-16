import { EMPTY_CAPABILITIES, isModuleEnabled } from '@aiyundong/module-sdk';
import { notFound } from 'next/navigation';
import { NoVenue } from '@/components/no-venue';
import { loadVenue, readJson, todayLocal } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { common } from '@/lib/i18n';
import { readLocale } from '@/lib/locale';
import type { GridDto } from '@/modules/court-booking/lib/types';
import { CourtsHub, type HubCourt } from '@/modules/scheduling/components/courts-hub';
import { LocationSlots, type LocationResource } from '@/modules/scheduling/components/location-slots';
import { pickLocation, readCourts, readLocations, readSchedule } from '@/modules/scheduling/lib/server';
import { st } from '@/modules/scheduling/messages';
import { canWriteStaff } from '@/modules/tenancy/lib/staff';

export const dynamic = 'force-dynamic';

export default async function SchedulingPage({ searchParams }: { searchParams: Promise<{ loc?: string }> }) {
  const caps = await getCapabilities();
  if (!caps.ok || !isModuleEnabled('scheduling', caps.ok ? caps.capabilities : EMPTY_CAPABILITIES)) notFound();
  const locale = await readLocale();
  const loaded = await loadVenue();
  if (!loaded.ok) return <NoVenue locale={locale} reason={loaded.reason} />;
  const { venue } = loaded;
  const t = st(locale);
  const { loc } = await searchParams;
  const today = todayLocal();

  const locs = await readLocations(venue);
  const location = pickLocation(locs.data?.locations ?? [], loc, venue.locationId);
  const courtsRes = location ? await readCourts(venue, location.id) : { status: 0, data: null };
  if (!location || !courtsRes.data) {
    return (
      <div className="sheet">
        <div className="empty">
          <b>{t.loadFail}</b>
          <a className="btn" href="">{common(locale).retry}</a>
        </div>
      </div>
    );
  }
  const [grid, schedules, all] = await Promise.all([
    readJson<GridDto>(`/v1/court-booking/venues/${location.id}/grid?date=${today}`, venue),
    Promise.all(courtsRes.data.resources.map((r) => readSchedule(venue, r.id, today))),
    readJson<{ resources: LocationResource[] }>(`/v1/scheduling/locations/${location.id}/slots?from=${today}&to=${today}`, venue),
  ]);

  const courts: HubCourt[] = courtsRes.data.resources.map((r, i) => {
    const slots = grid?.resources.find((g) => g.id === r.id)?.slots ?? [];
    return {
      id: r.id,
      name: r.name,
      slotMinutes: r.slotMinutes,
      displayIndex: r.displayIndex,
      status: r.status,
      hasSlots: (schedules[i]?.data?.resource.slots.length ?? 0) > 0,
      today: {
        free: slots.filter((s) => s.status === 'free').length,
        booked: slots.filter((s) => s.status === 'booked' || s.status === 'held').length,
        blocked: slots.filter((s) => s.status === 'blocked').length,
      },
    };
  });
  const stats = {
    courts: courts.length,
    openToday: courts.filter((x) => x.today.free + x.today.booked + x.today.blocked > 0).length,
    freeToday: courts.reduce((n, x) => n + x.today.free, 0),
    blockedToday: courts.reduce((n, x) => n + x.today.blocked, 0),
  };

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{t.title}</h1>
          <p>{location.name} · {location.addressLine}</p>
        </div>
      </div>
      <CourtsHub
        locale={locale}
        canWrite={canWriteStaff(venue.role)}
        today={today}
        locationId={location.id}
        locations={(locs.data?.locations ?? []).map((l) => ({ id: l.id, name: l.name }))}
        courts={courts}
        stats={stats}
      />
      <LocationSlots locale={locale} resources={all?.resources ?? null} />
    </>
  );
}
