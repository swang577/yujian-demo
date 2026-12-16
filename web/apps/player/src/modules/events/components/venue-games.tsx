import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { getI18n } from '@/lib/i18n/server';
import { loadGames, loadTournaments } from '../lib/data';
import { GameCard } from './game-card';
import { TournamentRow } from './tournament-row';

/** Upcoming games and tournaments of one club or one venue, on their directory pages. */
export async function VenueGames({ clubId, venueId }: { clubId?: string; venueId?: string }) {
  const [list, cups, { t, locale }] = await Promise.all([loadGames({ clubId, venueId, limit: 6 }), loadTournaments({ clubId, venueId, limit: 6 }), getI18n()]);
  return (
    <>
    <section className="sec" aria-label={t('ev.title')}>
      <h2>{t('ev.title')}</h2>
      {!cups.ok ? (
        <ServerError error={cups.error} />
      ) : cups.data.items.length === 0 ? (
        <p className="soft">{t('ev.empty.short')}</p>
      ) : (
        cups.data.items.map((item) => <TournamentRow key={item.id} item={item} t={t} locale={locale} />)
      )}
    </section>
    <section className="sec" aria-label={t('games.title')}>
      <h2>{t('games.title')}</h2>
      {!list.ok ? (
        <ServerError error={list.error} />
      ) : list.data.items.length === 0 ? (
        <p className="soft">
          {t('games.empty.hint')} <Link href={venueId ? `/meet/new?venue=${venueId}` : '/meet/new'}>{t('games.new')}</Link>
        </p>
      ) : (
        <div className="cols2">
          {list.data.items.map((game) => (
            <GameCard key={game.id} game={game} t={t} locale={locale} />
          ))}
        </div>
      )}
    </section>
    </>
  );
}
