import Link from 'next/link';
import { Art } from '@/components/demo-icons';
import { ServerError } from '@/components/server-error';
import { getI18n } from '@/lib/i18n/server';
import { tenantIds } from '@/lib/svc-data';
import { sportColor } from '@/lib/svc-types';
import { bookingVenue } from '@/modules/booking/lib/venue';
import { SportDots, unitText } from '@/modules/clubs/components/cards';
import { CopyAddress } from '@/modules/clubs/components/copy-address';
import { loadVenue, requireClubs } from '@/modules/clubs/lib/data';
import { bookable } from '@/modules/clubs/lib/directory';
import { VenueGames } from '@/modules/events/components/venue-games';
import { moduleOn } from '@/modules/register';

type Props = { params: Promise<{ venueId: string }> };

export async function generateMetadata({ params }: Props) {
  await requireClubs();
  const venue = await loadVenue((await params).venueId);
  return venue.ok ? { title: venue.data.name } : {};
}

export default async function ClubVenuePage({ params }: Props) {
  const caps = await requireClubs();
  const result = await loadVenue((await params).venueId);
  const { t } = await getI18n();
  if (!result.ok) {
    return (
      <div className="wrap page-end">
        <ServerError error={result.error} />
      </div>
    );
  }
  const venue = result.data;
  const eventsOn = moduleOn(caps, 'events');
  const sport = venue.sports[0] ?? 'badminton';
  const canBook = moduleOn(caps, 'court-booking') && bookable(venue, bookingVenue());
  // services lists coaches and classes of the configured merchants only
  const services = tenantIds().includes(venue.tenantId) && ['coaching', 'classes', 'packages'].some((id) => moduleOn(caps, id));
  const units = unitText(venue, t);

  return (
    <div className="wrap page-end cl-head">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/clubs">{t('clubs.title')}</Link> /{' '}
        <Link href={`/clubs/${venue.tenantId}`}>{venue.clubName}</Link> / {venue.name}
      </div>
      <div className="dhd" style={{ backgroundColor: sportColor(sport) }}>
        <span className="av" aria-hidden="true">
          <Art name={sport === 'fencing' ? 'mask' : 'badminton'} />
        </span>
        <div>
          <h2 role="heading" aria-level={1}>
            {venue.name}
          </h2>
          <p>{[venue.clubName, venue.cityName, venue.districtName].join(' · ')}</p>
          <SportDots sports={venue.sports} t={t} />
        </div>
      </div>
      <div className="res">
        <div className="sec">
          <h2>{t('clubs.venue.info')}</h2>
          <div className="src cl-address">
            {t('clubs.address')}
            <span>{venue.addressLine}</span>
            <CopyAddress address={venue.addressLine} />
          </div>
          {units ? (
            <div className="src">
              {t('clubs.units')}
              <span>{units}</span>
            </div>
          ) : null}
          <div className="src">
            {t('clubs.club')}
            <span>
              <Link href={`/clubs/${venue.tenantId}`}>{venue.clubName}</Link>
            </span>
          </div>
          {venue.note ? (
            <>
              <h3>{t('clubs.note')}</h3>
              <p className="cl-text">{venue.note}</p>
            </>
          ) : null}
        </div>
        <div className="sec stick cl-act">
          <h2>{t('clubs.actions')}</h2>
          {canBook ? (
            <>
              <Link className="btn" href="/court">
                {t('clubs.book')}
              </Link>
              <Link className="btn o" href="/venue">
                {t('clubs.detail')}
              </Link>
            </>
          ) : (
            <p className="soft">{t('clubs.book.off')}</p>
          )}
          {services ? (
            <Link className="btn o" href={`/services?sport=${sport}`}>
              {t('clubs.services')}
            </Link>
          ) : null}
          {eventsOn ? (
            <Link className="btn o" href={`/meet/new?venue=${venue.id}`}>
              {t('clubs.meet')}
            </Link>
          ) : (
            <button type="button" className="btn o" disabled>
              {t('clubs.meet')} · {t('clubs.soon')}
            </button>
          )}
        </div>
      </div>
      {eventsOn ? <VenueGames venueId={venue.id} /> : null}
    </div>
  );
}
