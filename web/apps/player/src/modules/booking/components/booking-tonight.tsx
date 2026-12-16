import { requestTime } from '@/lib/request-time';
import Link from 'next/link';
import type { Translate } from '@/lib/i18n';
import { todayShanghai } from '@/lib/time';
import { loadGrid } from '../lib/data';
import { freeEvening, yuan } from '../lib/logic';
import { bookingVenue } from '../lib/venue';
import './booking.css';

/** Home "tonight": the demo's venue card with tonight's real free slots. */
export async function BookingTonight({ t, signedIn }: { t: Translate; signedIn: boolean }) {
  const venue = bookingVenue();
  const grid = signedIn ? await loadGrid(venue.locationId, todayShanghai()) : null;
  const tonight = grid?.ok ? freeEvening(grid.data, requestTime()) : null;
  return (
    <div className="cols3">
      <Link href="/court" className="vcard">
        <b>{venue.name}</b>
        <span>{venue.area}</span>
        {tonight && tonight.count > 0 ? (
          <div>
            <em>{tonight.count}</em> {t('bk.tonight.free')} · {t('bk.tonight.from', { price: yuan(tonight.fromFen ?? 0) })}
          </div>
        ) : (
          <div>{tonight ? t('bk.tonight.none') : signedIn ? t('bk.court.title') : t('bk.tonight.signin')}</div>
        )}
      </Link>
    </div>
  );
}
