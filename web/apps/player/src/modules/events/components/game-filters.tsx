'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/components/i18n-provider';
import { CLUB_SPORTS, type ClubFilters as Regions } from '@/modules/clubs/lib/types';
import { GAME_TYPES, LEVELS, gamesHref, type GameQuery } from '../lib/games';

/** Every choice goes into the URL (W3). */
export function GameFilters({ query, cities }: { query: GameQuery; cities: Regions['cities'] }) {
  const { t } = useI18n();
  const router = useRouter();
  const districts = cities.find((c) => c.code === query.city)?.districts ?? [];
  const href = (change: Partial<GameQuery>) => gamesHref({ ...query, cursor: undefined, ...change });
  const go = (change: Partial<GameQuery>) => router.push(href(change), { scroll: false });
  const chip = (key: string, change: Partial<GameQuery>, on: boolean, text: string) => (
    <Link key={key} href={href(change)} aria-current={on ? 'true' : undefined} scroll={false}>
      {text}
    </Link>
  );

  return (
    <div className="cl-filters">
      <nav className="chips cl-chips" aria-label={t('games.level')}>
        {chip('all', { level: undefined }, !query.level, t('games.level.all'))}
        {LEVELS.map((n) => chip(String(n), { level: n }, query.level === n, t('games.level.n', { n })))}
      </nav>
      <nav className="chips cl-chips" aria-label={t('games.type')}>
        {chip('all', { type: undefined }, !query.type, t('games.type.all'))}
        {GAME_TYPES.map((type) => chip(type, { type }, query.type === type, t(`games.type.${type}`)))}
      </nav>
      <form className="cl-form" aria-label={t('clubs.filters')} onSubmit={(e) => e.preventDefault()}>
        <select aria-label={t('clubs.sport')} value={query.sport ?? ''} onChange={(e) => go({ sport: (e.target.value || undefined) as GameQuery['sport'], city: undefined, district: undefined })}>
          <option value="">{t('clubs.all')}</option>
          {CLUB_SPORTS.map((s) => (
            <option key={s} value={s}>
              {t(`clubs.sport.${s}`)}
            </option>
          ))}
        </select>
        <select aria-label={t('clubs.city')} value={query.city ?? ''} onChange={(e) => go({ city: e.target.value || undefined, district: undefined })}>
          <option value="">{t('clubs.city.all')}</option>
          {cities.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
        <select aria-label={t('clubs.district')} value={query.district ?? ''} disabled={!query.city} onChange={(e) => go({ district: e.target.value || undefined })}>
          <option value="">{t('clubs.district.all')}</option>
          {districts.map((d) => (
            <option key={d.code} value={d.code}>
              {d.name}
            </option>
          ))}
        </select>
        <input type="date" aria-label={t('games.date')} value={query.date ?? ''} onChange={(e) => go({ date: e.target.value || undefined })} />
      </form>
    </div>
  );
}
