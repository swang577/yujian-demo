import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { ClubCard } from '@/modules/clubs/components/cards';
import { ClubFilters } from '@/modules/clubs/components/club-filters';
import { loadClubFilters, loadClubList, requireClubs } from '@/modules/clubs/lib/data';
import { clubsHref, parseQuery } from '@/modules/clubs/lib/directory';

export const generateMetadata = pageTitle('clubs.title');

export default async function ClubsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireClubs();
  const query = parseQuery(await searchParams);
  const { t } = await getI18n();
  const [list, filters] = await Promise.all([loadClubList(query), loadClubFilters(query.sport)]);
  const filtered = Boolean(query.sport || query.city || query.district || query.q || query.cursor);

  return (
    <div className="wrap page-end">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / {t('clubs.title')}
      </div>
      <div className="sh discovery-head" data-photo={query.sport ?? 'hall'}>
        <div>
          <h2 role="heading" aria-level={1}>
            {t('clubs.title')}
          </h2>
          <p>{t('clubs.sub')}</p>
        </div>
      </div>
      <ClubFilters query={query} cities={filters.ok ? filters.data.cities : []} />
      {!list.ok ? (
        <ServerError error={list.error} />
      ) : list.data.items.length === 0 ? (
        <div className="sec">
          <h2>{filtered ? t('clubs.empty') : t('clubs.empty.none')}</h2>
          {filtered ? (
            <>
              <p className="soft">{t('clubs.empty.hint')}</p>
              <Link href="/clubs" className="btn o">
                {t('clubs.clear')}
              </Link>
            </>
          ) : null}
        </div>
      ) : (
        <>
          <div className="cols2">
            {list.data.items.map((club) => (
              <ClubCard key={club.tenantId} club={club} t={t} />
            ))}
          </div>
          {list.data.nextCursor ? (
            <p>
              <Link className="btn o" href={clubsHref({ ...query, cursor: list.data.nextCursor })}>
                {t('clubs.next')}
              </Link>
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
