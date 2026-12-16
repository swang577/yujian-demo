import { bookingVenue } from '@/modules/booking/lib/venue';
import Link from 'next/link';
import { Suspense } from 'react';
import { IconCourt, IconClass, IconCommunity, IconCup, IconGrid, IconGear, IconAdvisor, IconPin, IconChevronRight, SportIcon } from '@/components/icons';
import { HomeAgenda } from '@/components/home-agenda';
import { FamilyAgenda } from '@/components/family-agenda';
import { HomeSearch } from '@/components/home-search';
import { loadClubFilters, loadClubList } from '@/modules/clubs/lib/data';
import { unitKey } from '@/modules/clubs/lib/directory';
import { CLUB_SPORTS } from '@/modules/clubs/lib/types';
import { todayShanghai } from '@/lib/time';
import { requestTime } from '@/lib/request-time';
import { serverGet } from '@/lib/server-fetch';
import { ProductGrid } from '@/modules/shop/components/storefront';
import { isListings } from '@/modules/shop/lib/types';
import { HomeBanner } from '@/components/home-banner';
import { HomePlay } from '@/components/home-play';
import { ServerError } from '@/components/server-error';
import { loadGames, loadTournaments } from '@/modules/events/lib/data';
import { BoardTable } from '@/modules/rankings/components/board-table';
import { loadBoard } from '@/modules/rankings/lib/data';
import { SvcHomeBlocks } from '@/components/svc-home-blocks';
import {
  loadActiveMemberId,
  loadCapabilities,
  loadConsentStatus,
  loadHouseholds,
  loadMe,
  loadMember,
  loadSportProfile,
  loadSports,
  loadUnreadCount,
} from '@/lib/data';
import type { DictKey } from '@/lib/i18n';
import { getI18n } from '@/lib/i18n/server';
import { moduleOn } from '@/modules/register';
import type { HouseholdSummary, Member } from '@/modules/profiles/lib/types';
import { sportName } from '@/modules/sports/components/sport-band';
import { BookingTonight } from '@/modules/booking/components/booking-tonight';
import { TodoStrip } from '@/modules/todo/components/todo-strip';
import { buildTodoItems, type TodoItem } from '@/modules/todo/lib/todo';

type Household = {
  name: string;
  list: HouseholdSummary[];
  todo: TodoItem[];
  unread: number | null;
  activeName: string;
  locker: boolean;
  sportRows: Array<{ id: string; name: string; href: string; saved: boolean }>;
};

export default async function HomePage({searchParams}: {searchParams:Promise<{city?:string}>}) {
  const [me, {t, locale}, capabilities, sports, params] = await Promise.all([loadMe(),getI18n(),loadCapabilities(),loadSports(),searchParams]);
  const en = locale === 'en';
  const on = (slug:string) => moduleOn(capabilities,slug);
  const clubsOn = on('clubs');
  const eventsOn = on('events');
  const city = typeof params.city === 'string' && /^\d{6}$/.test(params.city) ? params.city : undefined;
  const [games,cups,board,clubs,regions,products] = await Promise.all([
    eventsOn ? loadGames({limit:8,city}) : null,
    eventsOn ? loadTournaments({limit:8,city}) : null,
    on('rankings') ? loadBoard({sport:'badminton',discipline:'singles',city},5) : null,
    clubsOn ? loadClubList({city}) : null,
    clubsOn ? loadClubFilters() : null,
    on('shop') ? serverGet('shop/listings?limit=4', isListings, {auth:false}) : null,
  ]);
  const activeSports = sports.ok ? sports.data.filter(s=>s.open) : [];
  const start = todayShanghai(new Date(requestTime()));
  const publicItems = [games,cups].flatMap(list => list?.ok ? list.data.items.map(g => ({
    at:g.startsAt,label:g.title,detail:g.venue.name,kind:'event' as const,
    href:`/${list === games ? 'meet' : 'events'}/${g.id}`,
  })) : []);
  const actions = [
    {href:'/court',text:t('bk.court.title'),icon:IconCourt,kind:'court',show:on('court-booking')},
    {href:'/services',text:en?'Coaches':'约教练',icon:IconClass,kind:'coach',show:on('coaching') || on('classes')},
    {href:'/meet',text:en?'Find a game':'找搭档',icon:IconCommunity,kind:'game',show:eventsOn},
    {href:'/events',text:en?'Tournaments':'报赛事',icon:IconCup,kind:'event',show:eventsOn},
    {href:'/clubs',text:t('nav.clubs'),icon:IconPin,kind:'venue',show:clubsOn},
    {href:'/mall',text:en?'Gear':'装备',icon:IconGear,kind:'gear',show:on('gear-catalog')},
    {href:'/advisor',text:t('fab.advisor'),icon:IconAdvisor,kind:'advisor',show:on('ai-advisor')},
    {href:'/sports',text:en?'All sports':'全部运动',icon:IconGrid,kind:'all',show:true},
  ];
  let family: Household | null = null;
  let familyError: React.ReactNode = null;
  let noHousehold: { count: number; familyOn: boolean } | null = null;

  if (me.ok) {
    const households = await loadHouseholds();
    const familyOn = moduleOn(capabilities, 'profiles') && moduleOn(capabilities, 'consent');
    if (!households.ok) {
      familyError = <ServerError error={households.error} title={t('home.error')} />;
    } else {
      const list = households.data;
      const members = list.flatMap((h) => h.members);
      if (members.length === 0) {
        noHousehold = { count: list.length, familyOn };
      } else {
        const activeId = await loadActiveMemberId();
        const active = members.find((m) => m.id === activeId) ?? members[0]!;
        const activeMembers = members.filter((m) => m.status === 'active').slice(0, 8);
        const [details, status, unread] = await Promise.all([
          Promise.all(activeMembers.map((m) => loadMember(m.id))),
          loadConsentStatus(),
          loadUnreadCount(),
        ]);
        const detailMap: Record<string, Pick<Member, 'body'>> = {};
        activeMembers.forEach((m, i) => {
          const d = details[i];
          if (d?.ok) detailMap[m.id] = d.data;
        });
        const todo = buildTodoItems({
          members,
          details: detailMap,
          requiredPending: status.ok ? status.data.requiredPending : [],
          unread,
        });
        const open = familyOn && sports.ok ? sports.data.filter((s) => s.open) : [];
        const profiles = active.status === 'active' ? await Promise.all(open.map((s) => loadSportProfile(active.id, s.id))) : [];
        family = {
          name: list[0]!.name,
          list,
          todo,
          unread,
          activeName: active.name,
          locker: active.status === 'active' && moduleOn(capabilities, 'gear-locker'),
          sportRows: open.map((s, i) => {
            const p = profiles[i];
            return {
              id: s.id,
              name: sportName(s, locale),
              href: active.status === 'active' ? `/family/members/${active.id}/sports/${s.id}` : `/family/members/${active.id}/consent`,
              saved: Boolean(p?.ok && p.data !== null),
            };
          }),
        };
      }
    }
  }

  const hour = (new Date(requestTime()).getUTCHours()+8)%24;
  const hello = hour<12 ? (en?'Good morning':'上午好') : hour<18 ? (en?'Good afternoon':'下午好') : (en?'Good evening':'晚上好');
  const members = family?.list.flatMap(h=>h.members).filter(m=>m.status==='active').map(({id,name})=>({id,name})) ?? [];
  return <div className="hy-width hy-home" data-guest={!me.ok}>
    <div className="hy-intro">
      <h1>{family ? hello+(en?', ':'，')+family.activeName : en?'What will you play today?':'今天，想玩什么？'}</h1>
      {regions?.ok && regions.data.cities.length > 0 && <details key={city} className="hy-locations">
        <summary><IconPin size={17}/>{regions.data.cities.find(c=>c.code===city)?.name ?? t('clubs.city.all')} ▾</summary>
        <div className="hy-menu"><Link href="/">{t('clubs.city.all')}</Link>
          {regions.data.cities.map(c=><Link key={c.code} href={`/?city=${c.code}`}>{c.name}</Link>)}
        </div>
      </details>}
      <HomeSearch en={en}/>
    </div>
    <div className="hy-split hy-lead">
      <HomeBanner courts={on('court-booking')} fencing={activeSports.some(s=>s.id==='fencing')}/>
      {me.ok ? <Suspense fallback={<div className="hy-box" aria-busy="true">{en?'Loading schedule…':'正在读取日程…'}</div>}>
        <FamilyAgenda start={start} members={members} classes={on('classes')} events={eventsOn} commerce={on('commerce')} lesson={t('p4.kind.lesson')}/>
      </Suspense> : <HomeAgenda start={start} personal={false} events={eventsOn} classes={on('classes')} items={publicItems} incomplete={Boolean(games && !games.ok || cups && !cups.ok)}/>}
    </div>
    <nav className="hy-actions" aria-label={t('play.quick')}>
      {actions.filter(a=>a.show).map(({href,text,icon:Icon,kind})=><Link key={href} data-action={kind} href={href}>
        <i className={`hy-icon ${kind}`}><Icon size={25}/></i>{text}
      </Link>)}
    </nav>
    {familyError}
    {noHousehold?.familyOn && <Link className="hy-box" href="/family">{t('switcher.none')} →</Link>}
    {games && cups && <HomePlay t={t} locale={locale} city={city} clubsOn={clubsOn} games={games} cups={cups}/>}
    {clubs && <section className="hy-box">
      <div className="hy-title"><h2><IconPin/>{t('clubs.title')}</h2>
        <Link href={city ? `/clubs?city=${city}`:'/clubs'}>{t('home.allVenues')}<IconChevronRight size={16}/></Link>
      </div>
      {!clubs.ok ? <ServerError error={clubs.error}/> : !clubs.data.items.length ? <p>{t('clubs.empty')}</p> :
        <div className="hy-venues">{clubs.data.items.slice(0,4).map(c=>
          <article key={c.tenantId}>
            <Link href={`/clubs/${c.tenantId}`}><b>{c.displayName}</b> ↗</Link>
            {c.venues.slice(0,2).map(v=><Link key={v.id} href={`/venues/${v.id}`}>{v.name} · {v.districtName}
              {v.unitCount!==null && ' · '+t(unitKey(v.sports),{n:v.unitCount})}</Link>)}
          </article>)}</div>}
    </section>}
    {family && <div className="hy-split">
      <section className="hy-box">
        <div className="hy-title"><h2>{t('home.sportsFor',{name:family.activeName})}</h2><Link href="/family">{t('upan.family')} →</Link></div>
        <div className="hy-links">
          {family.sportRows.map(row=><Link key={row.id} href={row.href}>{row.name} · {row.saved?t('common.saved'):t('sport.profile.none')}</Link>)}
          {family.locker && <Link href="/me#locker">{t('p4.gear.lockerView')}</Link>}
          <Link href="/orders">{t('upan.orders')}</Link>
          <Link href="/notifications">{t('channel.notifications')} {family.unread ?? ''}</Link>
        </div>
      </section>
      <TodoStrip items={family.todo} t={t}/>
    </div>}
    {!sports.ok ? <ServerError error={sports.error}/> :
      <section className="hy-sports">{activeSports.map(s=>{
        const known = CLUB_SPORTS.some(id=>id===s.id);
        const filter = `?sport=${encodeURIComponent(s.id)}`;
        return <article key={s.id} data-photo={s.id} className={`hy-box ${s.id==='fencing'?'navy':'green'}`}>
          <div className="hy-title"><h2><SportIcon size={25} iconKey={s.iconKey}/>{sportName(s,locale)}</h2>
            <Link href={`/sports/${s.id}`}>{t('home.more')} →</Link>
          </div>
          <div className="hy-links">
            {known && clubsOn && <Link href={`/clubs${filter}`}>{t('nav.clubs')}</Link>}
            {s.id==='badminton' && on('court-booking') && <Link href="/court">{t('bk.court.title')}</Link>}
            {known && eventsOn && <><Link href={`/meet${filter}`}>{t('nav.meet')}</Link><Link href={`/events${filter}`}>{t('ev.title')}</Link></>}
            {known && board && <Link href={`/rank${filter}`}>{t('rk.title')}</Link>}
            {known && on('gear-catalog') && <Link href={`/mall${filter}`}>{t('nav.mall')}</Link>}
            <Link href={`/sports/${s.id}#guide`}>{t('channel.guide')}</Link>
          </div>
        </article>;
      })}</section>}
    {on('court-booking') && (!city || clubs?.ok && clubs.data.items.some(c=>c.venues.some(v=>v.id===bookingVenue().locationId && v.cityCode===city))) && <section className="hy-box hy-tonight"><h2>{t('home.tonight')}</h2><BookingTonight t={t} signedIn={me.ok}/></section>}
    {products && <section className="hy-box">
      <div className="hy-title"><h2><IconGear/>{t('store.onSale')}</h2><Link href="/mall">{t('home.toMall')} →</Link></div>
      {!products.ok ? <ServerError error={products.error}/> : products.data.items.length ?
        <ProductGrid items={products.data.items} en={en}/> :
        <p>{t('svc.mall.emptyHint')}</p>}
    </section>}
    {board && <section className="hy-box">
      <div className="hy-title"><h2>{t('home.ranking')} · {t('nav.badminton')} {t('rk.singles')}</h2><Link href="/rank">{t('rk.all')} →</Link></div>
      {!board.ok ? <ServerError error={board.error}/> : !board.data.items.length ? <p>{t('rk.empty.hint')}</p> :
        <BoardTable rows={board.data.items} mine={new Set()} t={t} label={t('rk.home')}/>}
    </section>}
    <SvcHomeBlocks t={t} locale={locale} eventsOn={eventsOn}/>
    <details className="hy-box"><summary>{t('landing.soon')}</summary>
      <div className="hy-links">{['string','racket','shuttle','check','equipment','photo','custom','stores'].map(k=>
        <Link key={k} href={`/soon/${k}`}>{t(`channel.${k}` as DictKey)}</Link>)}</div>
    </details>
  </div>;
}
