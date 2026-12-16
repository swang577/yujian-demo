import Link from 'next/link';
import { Art } from '@/components/demo-icons';
import { ReviewRows } from '@/components/svc-review-list';
import { SvcReviewForm } from '@/components/svc-reviews';
import { loadMe } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import '@/components/svc.css';
import { todayShanghai } from '@/lib/time';
import { loadGrid, loadVenueRating, loadVenueReviews, renewOn401 } from '@/modules/booking/lib/data';
import { addDays, yuan } from '@/modules/booking/lib/logic';
import { bookingVenue, mockCashierUrl } from '@/modules/booking/lib/venue';

export const generateMetadata = pageTitle('bk.venue.crumb');

export default async function VenuePage() {
  const { t, locale } = await getI18n();
  const me = await loadMe();
  const venue = bookingVenue();
  // A coming weekday shows both off-peak and peak prices; today's grid may already be partly gone.
  let day = addDays(todayShanghai(), 1);
  while ([0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())) day = addDays(day, 1);
  const [grid, rating, reviews] = await Promise.all([
    loadGrid(venue.locationId, day),
    loadVenueRating(venue.locationId),
    loadVenueReviews(venue.locationId),
  ]);
  renewOn401(grid, '/venue');
  const slots = grid.ok ? grid.data.resources.flatMap((r) => r.slots) : [];
  const starts = slots.map((s) => s.displayLocal.start).sort();
  const ends = slots.map((s) => s.displayLocal.end).sort();
  const prices = slots.flatMap((s) => (s.priceFen === null ? [] : [s.priceFen]));
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  const price = !prices.length
    ? t('bk.venue.price.unknown')
    : low === high
      ? t('bk.venue.price.one', { price: yuan(low) })
      : t('bk.venue.price.range', { from: yuan(low), to: yuan(high) });
  const hours = starts.length ? `${starts[0]}–${ends[ends.length - 1]}` : '—';
  const rows: Array<[string, string]> = [
    [t('bk.venue.hours'), hours],
    [t('bk.venue.courts'), grid.ok && grid.data.resources.length ? t('bk.court.count', { n: grid.data.resources.length }) : '—'],
    [t('bk.venue.services'), t(mockCashierUrl() ? 'bk.venue.services.value' : 'bk.venue.services.value.unpaid')],
  ];

  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/court">{t('bk.crumb.court')}</Link> / {t('bk.venue.crumb')}
      </div>
      <div className="dhd" style={{ backgroundColor: '#0B7A5C' }}>
        <span className="av" aria-hidden="true">
          <Art name="badminton" />
        </span>
        <div>
          <h2>{venue.name}</h2>
          <p>
            {t('bk.sport.badminton')} · {venue.area} · {price}
          </p>
          {rating.ok && rating.data.averageRating !== null ? (
            <span className="pill">{t('bk.venue.rating', { score: rating.data.averageRating.toFixed(1), n: rating.data.count })}</span>
          ) : null}
        </div>
      </div>
      <div className="res">
        <div>
          <div className="sec">
            <h2 style={{ fontSize: 17 }}>{t('bk.venue.info')}</h2>
            {rows.map(([k, v]) => (
              <div className="src" key={k}>
                {k}
                <span>{v}</span>
              </div>
            ))}
          </div>
          <div className="sec">
            <h2 style={{ fontSize: 17 }}>{t('bk.venue.reviews')}</h2>
            {reviews.ok ? (
              <ReviewRows items={reviews.data.items} t={t} locale={locale} viewerId={me.ok ? me.data.id : null} target={{ type: 'venue_location', id: venue.locationId, sportId: venue.sportId, path: '/venue' }} />
            ) : (
              <p className="soft">{t('bk.venue.reviews.none')}</p>
            )}
            <SvcReviewForm targetType="venue_location" targetId={venue.locationId} sportId={venue.sportId} signedIn={me.ok} path="/venue" />
          </div>
        </div>
        <div>
          <div className="sec stick">
            <h2 style={{ fontSize: 18 }}>{t('bk.venue.book')}</h2>
            <div className="src">
              {t('bk.venue.price')}
              <span className="num">{price}</span>
            </div>
            <Link className="btn" style={{ width: '100%', marginTop: 12 }} href="/court">
              {t('bk.venue.open')}
            </Link>
            <Link className="btn o" style={{ width: '100%', marginTop: 8 }} href="/services">
              {t('bk.venue.coaches')}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
