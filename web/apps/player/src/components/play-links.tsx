import Link from 'next/link';
import type { Translate } from '@/lib/i18n';

/** Buttons to games, tournaments, clubs and hosting, for the sport hubs and 我的. */
export function PlayLinks({ t, sport, mine, eventsOn, clubsOn, rankingsOn }: { rankingsOn?: boolean; t: Translate; sport?: string; mine?: boolean; eventsOn: boolean; clubsOn: boolean }) {
  if (!eventsOn && !clubsOn) return null;
  const query = sport ? `?sport=${sport}` : '';
  return (
    <section className="sec playlinks" aria-labelledby="playlinks-h">
      <h2 id="playlinks-h">{t('play.title')}</h2>
      <div>
        {mine && eventsOn ? (
          <Link className="btn o" href="/me/signups">
            {t('games.mine')}
          </Link>
        ) : null}
        {eventsOn ? (
          <>
            <Link className="btn o" href={`/meet${query}`}>
              {t('nav.meet')}
            </Link>
            <Link className="btn o" href={`/events${query}`}>
              {t('ev.title')}
            </Link>
          </>
        ) : null}
        {rankingsOn ? (
          <>
            <Link className="btn o" href={`/rank${query}`}>
              {t('rk.title')}
            </Link>
            {mine ? (
              <Link className="btn o" href="/me/ratings">
                {t('rk.my')}
              </Link>
            ) : null}
          </>
        ) : null}
        {clubsOn ? (
          <Link className="btn o" href={`/clubs${query}`}>
            {t('nav.clubs')}
          </Link>
        ) : null}
        {eventsOn && clubsOn ? (
          <Link className="btn" href="/meet/new">
            {t('games.new')}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
