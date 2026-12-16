import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { getI18n } from '@/lib/i18n/server';
import { SportAvatar } from '@/components/sport-avatar';
import { sportColor } from '@/lib/svc-types';
import { SportDots, VenueLine } from '@/modules/clubs/components/cards';
import { loadClub, requireClubs } from '@/modules/clubs/lib/data';
import { VenueGames } from '@/modules/events/components/venue-games';
import { moduleOn } from '@/modules/register';

type Props = { params: Promise<{ clubId: string }> };

export async function generateMetadata({ params }: Props) {
  await requireClubs();
  const club = await loadClub((await params).clubId);
  return club.ok ? { title: club.data.displayName } : {};
}

export default async function ClubPage({ params }: Props) {
  const eventsOn = moduleOn(await requireClubs(), 'events');
  const result = await loadClub((await params).clubId);
  const { t } = await getI18n();
  if (!result.ok) {
    return (
      <div className="wrap page-end">
        <ServerError error={result.error} />
      </div>
    );
  }
  const club = result.data;
  return (
    <div className="wrap page-end cl-head">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/clubs">{t('clubs.title')}</Link> / {club.displayName}
      </div>
      <div className="dhd" style={{ backgroundColor: club.sports.length === 1 ? sportColor(club.sports[0]!) : '#2B3B4D' }}>
        <SportAvatar name={club.displayName} sport={club.sports[0]} />
        <div>
          <h2 role="heading" aria-level={1}>
            {club.displayName}
          </h2>
          <p>
            <SportDots sports={club.sports} t={t} />
          </p>
        </div>
      </div>
      {club.intro || club.publicPhone ? (
        <section className="sec">
          <h2>{t('clubs.intro')}</h2>
          {club.intro ? <p className="cl-text">{club.intro}</p> : null}
          {club.publicPhone ? (
            <div className="src">
              {t('clubs.phone')}
              <a className="num" href={`tel:${club.publicPhone}`}>
                {club.publicPhone}
              </a>
            </div>
          ) : null}
        </section>
      ) : null}
      <section className="sec">
        <h2>{t('clubs.venues')}</h2>
        {club.venues.length === 0 ? <p className="soft">{t('clubs.venues.none')}</p> : null}
        {club.venues.map((venue) => (
          <VenueLine key={venue.id} venue={venue} t={t} />
        ))}
      </section>
      {eventsOn ? (
        <VenueGames clubId={club.tenantId} />
      ) : (
        <div className="sec soon-block">
          <h2>{t('clubs.events')}</h2>
          <span className="tag">{t('clubs.soon')}</span>
          <p>{t('clubs.events.note')}</p>
        </div>
      )}
    </div>
  );
}
