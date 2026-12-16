import Link from 'next/link';
import type { Locale, Translate } from '@/lib/i18n';
import { sportColor } from '@/lib/svc-types';
import { levelRange, typeKey, whenText } from '../lib/games';
import type { GameItem } from '../lib/types';

const MAX_DOTS = 12;

/** The demo's game card: time, level, venue, filled places, "免费" and one action that opens the game. */
export function GameCard({ game, mine, t, locale }: { game: GameItem; mine?: boolean; t: Translate; locale: Locale }) {
  const level = levelRange(game.levelMin, game.levelMax);
  const full = game.takenCount >= game.capacity;
  const action = mine ? 'games.card.mine' : game.signupState !== 'open' ? 'games.card.view' : full ? 'games.card.full' : 'games.card.join';
  return (
    <article className="gm">
      <div className="gmt">
        <b>{whenText(game.startsAt, game.endsAt, locale)}</b>
        {game.sportId === 'badminton' ? <span className="lvb">{t(level.key, { n: level.n })}</span> : null}
      </div>
      <div className="gmv">
        <span className="sdot" style={{ background: sportColor(game.sportId) }} aria-hidden="true" />
        {t(`clubs.sport.${game.sportId}`)} · {game.venue.name}
      </div>
      <div className="gmd">
        {game.capacity <= MAX_DOTS
          ? Array.from({ length: game.capacity }, (_, i) => <i key={i} className={i < game.takenCount ? 'on' : undefined} aria-hidden="true" />)
          : null}
        <span>
          {game.disciplines.map((d) => t(typeKey({ discipline: d }))).join(' / ')} · {t('games.places', { n: game.takenCount, total: game.capacity })}
        </span>
      </div>
      <div className="gmf">
        <span>
          <b>{t('games.free')}</b> {game.title}
        </span>
        <Link className={`btn ${mine || full || game.signupState !== 'open' ? 'o' : ''}`} href={`/meet/${game.id}`} aria-label={`${t(action)} ${game.title}`}>
          {t(action)}
        </Link>
      </div>
    </article>
  );
}
