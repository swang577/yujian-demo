import { IconSearch } from './icons';

export function HomeSearch({ en, query = '' }: { en: boolean; query?: string }) {
  const label = en ? 'Sports, venues, coaches, events or gear' : '搜索运动、场馆、教练、赛事、装备';
  return <form className="hy-search" role="search" action="/search" method="get">
    <IconSearch size={21}/><input name="q" maxLength={50} defaultValue={query} type="search" required placeholder={label} aria-label={label}/>
    <button type="submit">{en ? 'Search' : '搜索'}</button>
  </form>;
}
