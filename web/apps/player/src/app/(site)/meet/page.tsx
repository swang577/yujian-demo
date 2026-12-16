import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import type { DictKey } from '@/lib/i18n';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { loadActiveMemberId, loadHouseholds, loadMe, loadSportProfile } from '@/lib/data';
import { loadClubFilters } from '@/modules/clubs/lib/data';
import { GameCard } from '@/modules/events/components/game-card';
import { GameFilters } from '@/modules/events/components/game-filters';
import { loadGames, loadMySignups, requireEvents } from '@/modules/events/lib/data';
import { LEVELS, gamesHref, parseGameQuery } from '@/modules/events/lib/games';

export const generateMetadata = pageTitle('games.title');

/** The viewer's own badminton level, when the active member has one. */
async function myLevel() {
  const [households, activeId] = await Promise.all([loadHouseholds(), loadActiveMemberId()]);
  const member = households.ok ? households.data.flatMap((h) => h.members).find((m) => m.id === activeId) : undefined;
  if (!member || member.status !== 'active') return null;
  const profile = await loadSportProfile(member.id, 'badminton');
  const level = profile.ok ? Number(profile.data?.sportProfile.level) : NaN;
  return { member, level: (LEVELS as readonly number[]).includes(level) ? level : null };
}

export default async function MeetPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireEvents();
  const query = parseGameQuery(await searchParams);
  const [{ t, locale }, me] = await Promise.all([getI18n(), loadMe()]);
  const [list, filters, mine, level] = await Promise.all([
    loadGames(query),
    loadClubFilters(query.sport),
    me.ok ? loadMySignups('upcoming') : null,
    me.ok ? myLevel() : null,
  ]);
  const joined = new Set(mine?.ok ? mine.data.items.filter((e) => e.status !== 'cancelled').map((e) => e.event.id) : []);
  const filtered = Object.keys(query).length > 0;

  return (
    <div className="wrap page-end">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / {t('games.title')}
      </div>
      <div className="sh discovery-head" data-photo={query.sport ?? 'hall'}>
        <div>
          <h2 role="heading" aria-level={1}>
            {t('games.title')}
          </h2>
          <p>{t('games.sub')}</p>
        </div>
        <Link className="btn" href="/meet/new">
          {t('games.new')}
        </Link>
      </div>
      <div className="res">
        <div>
          <GameFilters query={query} cities={filters.ok ? filters.data.cities : []} />
          {!list.ok ? (
            <ServerError error={list.error} />
          ) : list.data.items.length === 0 ? (
            <div className="sec">
              <h2>{t('games.empty')}</h2>
              <p className="soft">{t('games.empty.hint')}</p>
              {filtered ? (
                <Link href="/meet" className="btn o">
                  {t('clubs.clear')}
                </Link>
              ) : null}
            </div>
          ) : (
            <>
              <div className="cols2">
                {list.data.items.map((game) => (
                  <GameCard key={game.id} game={game} mine={joined.has(game.id)} t={t} locale={locale} />
                ))}
              </div>
              {list.data.nextCursor ? (
                <p>
                  <Link className="btn o" href={gamesHref({ ...query, cursor: list.data.nextCursor })}>
                    {t('clubs.next')}
                  </Link>
                </p>
              ) : null}
            </>
          )}
        </div>
        <div>
          <div className="sec cl-act">
            {level?.level ? (
              <p>
                <b>{level.member.name}</b> · <span className="lvb">{t('games.level.n', { n: level.level })}</span> {t(`sport.level.${level.level}` as DictKey)}
              </p>
            ) : (
              <>
                <h2>{t('games.mylevel')}</h2>
                <p className="soft">{t('games.mylevel.hint')}</p>
                <Link className="btn o" href={level ? `/family/members/${level.member.id}/sports/badminton` : me.ok ? '/family' : '/login?next=%2Fmeet'}>
                  {t('games.mylevel.set')}
                </Link>
              </>
            )}
            {me.ok ? (
              <Link className="btn o" href="/me/signups">
                {t('games.mine')}
              </Link>
            ) : null}
          </div>
          <div className="sec">
            <h2>{t('games.lv')}</h2>
            {LEVELS.map((n) => (
              <div key={n} className="src">
                <span>
                  <span className="lvb">{t('games.level.n', { n })}</span> <b>{t(`sport.level.${n}`)}</b>
                </span>
                <span>{t(`games.lv.${n}`)}</span>
              </div>
            ))}
          </div>
          <div className="sec">
            <h2>{t('games.rules')}</h2>
            {(['free', 'court', 'waitlist', 'cancel'] as const).map((rule) => (
              <div key={rule} className="src">
                {t(`games.rule.${rule}`)}
                <span>{t(`games.rule.${rule}.body`)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
