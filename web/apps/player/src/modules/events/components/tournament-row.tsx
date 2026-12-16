import Link from 'next/link';
import { Chip } from '@/components/ui';
import type { Locale, Translate } from '@/lib/i18n';
import { sportColor } from '@/lib/svc-types';
import { yuan } from '@/modules/booking/lib/logic';
import { typeKey } from '../lib/games';
import { dayBlock, stateOf } from '../lib/tournaments';
import type { GameItem } from '../lib/types';

/** The demo's calendar row (.ev): date block in the sport colour, title, where, and the signup state. */
export function TournamentRow({ item, t, locale }: { item: GameItem; t: Translate; locale: Locale }) {
  const date = dayBlock(item.startsAt, locale);
  const state = stateOf(item);
  return (
    <Link className="ev" href={`/events/${item.id}`}>
      <span className="dt" style={{ background: sportColor(item.sportId) }}>
        <b>{date.day}</b>
        <span>{date.month}</span>
      </span>
      <span className="ev-body">
        <b>{item.title}</b>
        <span>{[t(`clubs.sport.${item.sportId}`), item.disciplines.map((d) => t(typeKey({ discipline: d }))).join(' / '), item.venue.name, item.club.name].filter(Boolean).join(' · ')}</span>
        <span>{[t('games.places', { n: item.takenCount, total: item.capacity }), item.minFeeFen ? t('ev.fee.from', { price: yuan(item.minFeeFen) }) : t('ev.fee.free')].join(' · ')}</span>
      </span>
      <span className="x">
        <Chip tone={state.tone}>{t(state.key)}</Chip>
      </span>
    </Link>
  );
}
