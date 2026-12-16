import { EMPTY_CAPABILITIES, isModuleEnabled } from '@aiyundong/module-sdk';
import { notFound } from 'next/navigation';
import { CourtBoard } from '@/components/court-board';
import { NoVenue } from '@/components/no-venue';
import { loadVenue, readJson, todayLocal, type DaySheetRow, type Grid } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { readLocale } from '@/lib/locale';

export default async function CourtBookingPage() {
  const caps = await getCapabilities();
  if (!caps.ok || !isModuleEnabled('court-booking', caps.ok ? caps.capabilities : EMPTY_CAPABILITIES)) notFound();
  const locale = await readLocale();
  const loaded = await loadVenue();
  if (!loaded.ok) return <NoVenue locale={locale} reason={loaded.reason} />;
  const { venue } = loaded;
  const date = todayLocal();
  const [grid, sheet] = await Promise.all([
    readJson<Grid>(`/v1/court-booking/venues/${venue.locationId}/grid?date=${date}`, venue),
    readJson<{ rows: DaySheetRow[] }>(`/v1/front-desk/day-sheet?date=${date}`, venue),
  ]);
  const en = locale === 'en';
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{en ? 'Court booking' : '订场'}</h1>
          <p>{venue.locationName} · {venue.addressLine}</p>
        </div>
        <a className="btn" href="/court-booking/setup">{en ? 'Venue setup' : '场馆设置'}</a>
      </div>
      <CourtBoard
        locale={locale}
        venue={{ locationId: venue.locationId, locationName: venue.locationName, role: venue.role }}
        initialDate={date}
        initialGrid={grid}
        initialSheet={sheet?.rows ?? []}
      />
    </>
  );
}
