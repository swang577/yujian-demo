import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { loadClubFilters } from '@/modules/clubs/lib/data';
import { TournamentFilters } from '@/modules/events/components/tournament-filters';
import { TournamentRow } from '@/modules/events/components/tournament-row';
import { loadTournaments, requireEvents } from '@/modules/events/lib/data';
import { parseTournamentQuery, tournamentsHref } from '@/modules/events/lib/tournaments';

export const generateMetadata = pageTitle('ev.title');

export default async function EventsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireEvents();
  const query = parseTournamentQuery(await searchParams);
  const [{ t, locale }, list, filters] = await Promise.all([getI18n(), loadTournaments(query), loadClubFilters(query.sport)]);
  const filtered = Object.keys(query).length > 0;

  return (
    <div className="wrap page-end">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / {t('ev.title')}
      </div>
      <div className="sh discovery-head" data-photo={query.sport ?? 'equipment'}>
        <div>
          <h2 role="heading" aria-level={1}>
            {t('ev.title')}
          </h2>
          <p>{t('ev.sub')}</p>
        </div>
        <Link className="btn o" href="/me/signups">
          {t('games.mine')}
        </Link>
      </div>
      <TournamentFilters query={query} cities={filters.ok ? filters.data.cities : []} />
      {!list.ok ? (
        <ServerError error={list.error} />
      ) : list.data.items.length === 0 ? (
        <div className="sec">
          <h2>{t('ev.empty')}</h2>
          <p className="soft">{t('ev.empty.hint')}</p>
          {filtered ? (
            <Link href="/events" className="btn o">
              {t('clubs.clear')}
            </Link>
          ) : null}
        </div>
      ) : (
        <>
          {list.data.items.map((item) => (
            <TournamentRow key={item.id} item={item} t={t} locale={locale} />
          ))}
          {list.data.nextCursor ? (
            <p>
              <Link className="btn o" href={tournamentsHref({ ...query, cursor: list.data.nextCursor })}>
                {t('clubs.next')}
              </Link>
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
