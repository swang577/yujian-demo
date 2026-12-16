import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { loadHouseholds } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { ShareBrowse } from '@/modules/booking/components/share-browse';
import { renewOn401 } from '@/modules/booking/lib/data';
import { isListings, isOpenPlaces, isShares } from '@/modules/booking/lib/share';
import { bookingVenue } from '@/modules/booking/lib/venue';
import '@/components/svc.css';

export const generateMetadata = pageTitle('bx.pool.title');

export default async function SharePage() {
  const { t } = await getI18n();
  const venue = bookingVenue();
  const base = `court-booking/venues/${venue.locationId}`;
  const [open, listings, mine, households] = await Promise.all([
    serverGet(`${base}/open-shares`, isOpenPlaces, { auth: false }),
    serverGet(`${base}/listings`, isListings, { auth: false }),
    serverGet('court-booking/shares/mine', isShares),
    loadHouseholds(),
  ]);
  renewOn401(mine, '/court/share');
  const failed = [open, listings, mine].find((r) => !r.ok);
  const children = households.ok ? households.data.flatMap((h) => h.members).filter((m) => m.who !== 'self' && m.status === 'active') : [];
  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/court">{t('bk.crumb.court')}</Link> / {t('bx.pool.title')}
      </div>
      <h1 className="booking-h">{t('bx.pool.title')}</h1>
      <p className="booking-note">{venue.name} · {t('bx.pool.sub')}</p>
      {failed && !failed.ok ? <ServerError error={failed.error} /> : null}
      <ShareBrowse
        open={open.ok ? open.data.bookings : []}
        listings={listings.ok ? listings.data.bookings : []}
        mine={mine.ok ? mine.data.shares : []}
        children={children.map((c) => ({ id: c.id, name: c.name }))}
      />
    </div>
  );
}
