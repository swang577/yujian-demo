import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { Chip } from '@/components/ui';
import { loadHouseholds } from '@/lib/data';
import { requireSession } from '@/lib/guard';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { stamp } from '@/modules/events/lib/tournaments';
import { ListingControl } from '@/modules/rankings/components/listing-control';
import { loadMemberRatings, requireRankings } from '@/modules/rankings/lib/data';
import { deltaText } from '@/modules/rankings/lib/query';

export const generateMetadata = pageTitle('rk.my');

export default async function MyRatingsPage() {
  await requireRankings();
  const households = await loadHouseholds();
  requireSession(households, '/me/ratings');
  const { t, locale } = await getI18n();
  const members = households.ok ? households.data.flatMap((h) => h.members) : [];
  const read = await Promise.all(members.map(async (member) => ({ member, result: await loadMemberRatings(member.id) })));
  // Members this account may not act for are left out; other failures are shown.
  const shown = read.filter(({ result }) => result.ok || result.status !== 403);

  return (
    <div className="wrap page-end page-narrow cl-head">
      <div className="crumb">
        <Link href="/me">{t('tab.me')}</Link> / {t('rk.my')}
      </div>
      <div className="sh">
        <div>
          <h2 role="heading" aria-level={1}>
            {t('rk.my')}
          </h2>
          <p>{t('rk.note')}</p>
        </div>
        <Link className="btn o" href="/rank">
          {t('rk.title')}
        </Link>
      </div>
      {!households.ok ? <ServerError error={households.error} /> : null}
      {households.ok && shown.length === 0 ? <p className="sec soft">{t('rk.my.none')}</p> : null}
      {shown.map(({ member, result }) => (
        <section key={member.id} className="sec" aria-label={member.name}>
          <h2>{member.name}</h2>
          {!result.ok ? (
            <ServerError error={result.error} />
          ) : (
            <>
              {result.data.ratings.length === 0 ? <p className="soft">{t('rk.my.empty')}</p> : null}
              {result.data.ratings.map((rating) => (
                <div key={`${rating.sportId}:${rating.discipline}`} className="rk-rating">
                  <p>
                    <b>
                      {t(`clubs.sport.${rating.sportId}`)} · {t(`rk.${rating.discipline}`)}
                    </b>{' '}
                    <span className="num rk-num">{rating.rating}</span>{' '}
                    <span className="soft">
                      {[rating.rank ? t('rk.overall', { n: rating.rank }) : t('rk.unranked'), t('rk.played', { n: rating.matches, w: rating.wins })].join(' · ')}
                    </span>{' '}
                    {rating.provisional ? <Chip tone="warn">{t('rk.provisional')}</Chip> : null}
                  </p>
                  {rating.changes.map((change) => (
                    <div key={change.matchId} className="src">
                      <Link href={`/events/${change.eventId}#results`}>
                        {change.eventTitle} · {stamp(change.playedAt, locale)}
                      </Link>
                      <span className="num">
                        {t(change.won ? 'rk.won' : 'rk.lost')} · {change.rating - change.delta} → {change.rating} ({deltaText(change.delta)})
                      </span>
                    </div>
                  ))}
                </div>
              ))}
              <ListingControl memberId={member.id} name={member.name} minor={result.data.minor} mode={result.data.listing.mode} publicName={result.data.listing.publicName} />
            </>
          )}
        </section>
      ))}
    </div>
  );
}
