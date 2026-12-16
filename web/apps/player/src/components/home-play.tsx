import Link from 'next/link';
import { ServerError } from './server-error';
import { IconPin, IconCup, IconChevronRight } from './icons';
import type { ApiResult } from '@/lib/api-result';
import type { Locale, Translate } from '@/lib/i18n';
import { whenText } from '@/modules/events/lib/games';
import { dayBlock, stateOf } from '@/modules/events/lib/tournaments';
import type { GameList } from '@/modules/events/lib/types';
import { yuan } from '@/modules/booking/lib/logic';

export function HomePlay({ t, locale, games, cups, city, clubsOn }: {
  t: Translate; locale: Locale; games: ApiResult<GameList>; cups: ApiResult<GameList>; city?:string; clubsOn:boolean;
}) {
  const en = locale === 'en';
  const suffix = city ? `?city=${city}` : '';
  return <div className="hy-split">
    <section className="hy-box">
      <div className="hy-title"><h2><IconPin/>{en ? 'Upcoming games' : '近期球局'}</h2>
        {clubsOn && <Link className="hy-create" href="/meet/new">＋ {t('games.new')}</Link>}
        <Link href={`/meet${suffix}`}>{t('home.more')}<IconChevronRight size={15}/></Link>
      </div>
      {!games.ok ? <ServerError error={games.error}/> : !games.data.items.length ? <p>{t('games.empty.hint')}</p> :
        games.data.items.slice(0,3).map(g => {
          const left = Math.max(0,g.capacity - g.takenCount);
          return <Link key={g.id} className="hy-game" href={`/meet/${g.id}`}>
            <span className={`hy-thumb ${g.sportId}`}></span>
            <div><b>{g.title}</b><small>{t(`clubs.sport.${g.sportId}`)} · {g.disciplines.map(d=>t(`games.type.${d}`)).join('/')} · {g.venue.name} · {whenText(g.startsAt,g.endsAt,locale)}</small></div>
            <small>{g.takenCount}/{g.capacity}{en?' players':' 人'}</small>
            <strong>{g.signupState !== 'open' ? t('games.card.view') : !left ? t('games.card.full') : t('games.card.join')}</strong>
          </Link>;
        })}
    </section>
    <section className="hy-box">
      <div className="hy-title"><h2><IconCup/>{en?'Tournaments':'近期赛事'}</h2>
        <Link href="/me/signups">{t('games.mine')}</Link>
        <Link href={`/events${suffix}`}>{t('home.more')}<IconChevronRight size={15}/></Link>
      </div>
      {!cups.ok ? <ServerError error={cups.error}/> : !cups.data.items.length ? <p>{t('ev.empty.short')}</p> :
        cups.data.items.slice(0,3).map((g,i) => {
          const date = dayBlock(g.startsAt,locale);
          return <Link key={g.id} href={`/events/${g.id}`} className={i ? 'hy-cup' : `hy-poster ${g.sportId}`}>
            <div><b>{g.title}</b><small>{date.month} {date.day}{en?'':'日'} · {g.venue.name} · {g.minFeeFen ? t('ev.fee.from',{price:yuan(g.minFeeFen)}) : t('ev.fee.free')}</small></div>
            <strong>{t(stateOf(g).key)}</strong>
          </Link>;
        })}
    </section>
  </div>;
}
