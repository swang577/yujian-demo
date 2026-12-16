import Link from 'next/link';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { loadCapabilities } from '@/lib/data';
import { moduleOn } from '@/modules/register';
import { isIsoDate, todayShanghai } from '@/lib/time';
import { BookingCourt } from '@/modules/booking/components/booking-court';
import { loadGrid, loadOrders, renewOn401 } from '@/modules/booking/lib/data';
import { mySlots } from '@/modules/booking/lib/logic';
import { bookingVenue } from '@/modules/booking/lib/venue';

export const generateMetadata = pageTitle('bk.court.title');

export default async function CourtPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const [{ t }, query] = await Promise.all([getI18n(), searchParams]);
  const venue = bookingVenue();
  const today = todayShanghai();
  const date = query.date && isIsoDate(query.date) && query.date >= today ? query.date : today;
  const [grid, orders] = await Promise.all([loadGrid(venue.locationId, date), loadOrders()]);
  renewOn401(grid, `/court?date=${date}`);

  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/sports/badminton">{t('nav.badminton')}</Link> / {t('bk.crumb.court')}
      </div>
      <div className="sh">
        <div>
          <h1 className="booking-h">{t('bk.court.title')}</h1>
          <p>{t('bk.court.sub')}</p>
        </div>
      </div>
      <BookingCourt
        venue={{ locationId: venue.locationId, name: venue.name, area: venue.area }}
        today={today}
        initialDate={date}
        initialGrid={grid.ok ? grid.data : null}
        initialError={grid.ok ? null : grid.error}
        mine={orders.ok ? mySlots(orders.data.items) : {}}
        meetOn={moduleOn(await loadCapabilities(), 'events')}
      />
      <div className="sec" style={{ marginTop: 20 }}>
        <div className="sh" style={{ marginBottom: 8 }}>
          <div>
            <h2 style={{ margin: 0 }}>{t('bx.pool.title')}</h2>
            <p>{venue.name} · {t('bx.pool.sub')}</p>
          </div>
          <Link href="/court/share" className="btn o sm">{t('bx.share.browse')}</Link>
        </div>
      </div>
    </div>
  );
}
