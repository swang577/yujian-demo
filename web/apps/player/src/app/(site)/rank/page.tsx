import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { loadHouseholds, loadMe } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { loadClubFilters, loadClubList } from '@/modules/clubs/lib/data';
import { BoardFilters } from '@/modules/rankings/components/board-filters';
import { BoardTable } from '@/modules/rankings/components/board-table';
import { loadBoard, loadMemberRatings, requireRankings } from '@/modules/rankings/lib/data';
import { parseBoardQuery, rankHref } from '@/modules/rankings/lib/query';

export const generateMetadata = pageTitle('rk.title');

export default async function RankPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireRankings();
  const query = parseBoardQuery(await searchParams);
  const [{ t }, board, filters, clubs, me] = await Promise.all([
    getI18n(),
    loadBoard(query),
    loadClubFilters(query.sport),
    loadClubList({ sport: query.sport }),
    loadMe(),
  ]);
  // The family's public codes and overall places, matched to the board by code only.
  const households = me.ok ? await loadHouseholds() : null;
  const members = households?.ok ? households.data.flatMap((h) => h.members) : [];
  const read = await Promise.all(members.map(async (member) => ({ member, result: await loadMemberRatings(member.id) })));
  const family = read.flatMap(({ member, result }) => (result.ok ? [{ member, data: result.data }] : []));
  const mine = new Set(family.map((f) => f.data.listing.code));
  const places = family.flatMap(({ member, data }) =>
    data.ratings.filter((r) => r.sportId === query.sport && r.discipline === query.discipline).map((r) => ({ member, rating: r })),
  );
  const filtered = Boolean(query.city || query.club || query.age);
  const title = `${t(`clubs.sport.${query.sport}`)} ${query.sport === 'badminton' ? t(`rk.${query.discipline}`) : ''}`.trim();

  return (
    <div className="wrap page-end">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / {t('rk.title')}
      </div>
      <div className="sh">
        <div>
          <h2 role="heading" aria-level={1}>
            {t('rk.title')}
          </h2>
          <p>{t('rk.sub')}</p>
        </div>
        <Link className="btn o" href="/me/ratings">
          {t('rk.my')}
        </Link>
      </div>
      <BoardFilters query={query} cities={filters.ok ? filters.data.cities : []} clubs={clubs.ok ? clubs.data.items.map((c) => ({ tenantId: c.tenantId, name: c.displayName })) : []} />
      {!board.ok ? (
        <ServerError error={board.error} />
      ) : board.data.items.length === 0 ? (
        <div className="sec">
          <h2>{t('rk.empty')}</h2>
          <p className="soft">{t('rk.empty.hint')}</p>
          {filtered ? (
            <Link href={rankHref({ sport: query.sport, discipline: query.discipline })} className="btn o">
              {t('clubs.clear')}
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="sec">
          <BoardTable rows={board.data.items} mine={mine} t={t} label={title} />
          {board.data.nextCursor ? (
            <p>
              <Link className="btn o" href={rankHref({ ...query, cursor: board.data.nextCursor })}>
                {t('clubs.next')}
              </Link>
            </p>
          ) : null}
        </div>
      )}
      {places.length ? (
        <div className="sec" aria-label={t('rk.family')}>
          <h2>{t('rk.family')}</h2>
          {places.map(({ member, rating }) => (
            <div key={member.id} className="src rk-mine">
              <b>{member.name}</b>
              <span className="num">
                {rating.rank ? t('rk.overall', { n: rating.rank }) : t('rk.unranked')} · {rating.rating}
                {rating.provisional ? ` · ${t('rk.provisional')}` : ''}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      <p className="soft">{t('rk.note')}</p>
    </div>
  );
}
