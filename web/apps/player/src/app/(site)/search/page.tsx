import Link from 'next/link';
import { HomeSearch } from '@/components/home-search';
import { loadCapabilities, loadSports } from '@/lib/data';
import { getI18n } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { loadCoaches, loadTemplates } from '@/lib/svc-data';
import { coachName, listUnder, type SearchHit } from '@/lib/svc-types';
import { loadClubList } from '@/modules/clubs/lib/data';
import { loadGames, loadTournaments } from '@/modules/events/lib/data';
import { moduleOn } from '@/modules/register';
import { sportName } from '@/modules/sports/components/sport-band';

export default async function SearchPage({ searchParams }: {searchParams:Promise<{q?:string|string[]}>}) {
  const [{q}, {locale,t}, caps] = await Promise.all([searchParams,getI18n(),loadCapabilities()]);
  const en = locale === 'en';
  const query = (typeof q === 'string' ? q : '').trim().slice(0,50);
  const match = (value:string) => value.toLowerCase().includes(query.toLowerCase());
  const enabled = (id:string) => query && moduleOn(caps,id);
  const [sports,clubs,coaches,classes,games,cups,gear] = await Promise.all([
    loadSports(), enabled('clubs') ? loadClubList({q:query}) : null, enabled('coaching') ? loadCoaches() : null,
    enabled('classes') ? loadTemplates() : null, enabled('events') ? loadGames({limit:50}) : null,
    enabled('events') ? loadTournaments({limit:50}) : null,
    enabled('gear-search') ? serverGet(`gear-search/products?limit=8&q=${encodeURIComponent(query)}`,listUnder<'items',SearchHit>('items'),{auth:false}) : null,
  ]);
  const name = (id:string) => sports.ok ? sports.data.find(s=>s.id===id)?.nameZh ?? id : id;
  const results: {label:string;href:string;type:string}[] = [];
  if (sports.ok) for (const s of sports.data) if (s.open && match([s.nameZh,s.nameEn,s.id].join(' '))) results.push({label:sportName(s,locale),href:`/sports/${s.id}`,type:t('tab.sports')});
  if (clubs?.ok) for (const club of clubs.data.items) results.push({label:club.displayName,href:`/clubs/${club.tenantId}`,type:t('nav.clubs')});
  for (const c of coaches?.items ?? []) if (match([coachName(c),c.credential,c.sportId,name(c.sportId)].join(' '))) results.push({label:coachName(c),href:`/services/coaches/${c.id}`,type:t('home.coaches')});
  for (const c of classes?.items ?? []) if (match(c.name)) results.push({label:c.name,href:`/services/classes/${c.id}`,type:t('nav.services')});
  for (const [list,path] of [[games,'meet'],[cups,'events']] as const) if (list?.ok) for (const g of list.data.items) {
    if (match([g.title,g.venue.name,g.club.name,g.sportId,name(g.sportId)].join(' '))) results.push({label:g.title,href:`/${path}/${g.id}`,type:t(path==='meet'?'nav.meet':'ev.title')});
  }
  if (gear?.ok) for (const g of gear.data.items) results.push({label:g.nameZh,href:`/mall/${g.productId}`,type:t('nav.mall')});
  const partial = [clubs,gear,sports,games,cups].some(r=>r&&!r.ok) || coaches?.error || classes?.error;
  return <div className="hy-width hy-results">
    <HomeSearch en={en} query={query}/>
    <section className="hy-box"><h1>{en ? 'Search results' : '搜索结果'} · {query}</h1>
      {partial && <p role="status">{en?'Some sources are unavailable. Try again later.':'部分内容暂时无法查询，请稍后再试。'}</p>}
      {!results.length && !partial && <p>{en?'No matches. Try a different term.':'暂无匹配结果，请换个关键词。'}</p>}
      {results.map(r=><Link key={r.href} href={r.href}><small>{r.type}</small>{r.label}<span>→</span></Link>)}
      {query && <p>{en ? 'Local matches include the next 50 games and 50 tournaments.':'球局和赛事各检索最近的 50 场。'}</p>}
    </section>
  </div>;
}
