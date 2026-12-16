'use client';

import { BrandMark } from '@aiyundong/config/brand';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef, type ReactNode } from 'react';
import { IconBell, IconChevronDown, IconOrders, SportIcon } from './icons';
import type { Sport } from '@/modules/sports/lib/types';
import { sportName } from '@/modules/sports/components/sport-band';
import type { HouseholdSummary } from '@/modules/profiles/lib/types';
import type { DictKey } from '@/lib/i18n';
import { TabIcon, type TabIconName } from './demo-icons';
import { useI18n } from './i18n-provider';
import { LanguageToggle } from './language-toggle';
import { MemberSwitcher } from './member-switcher';

export type ShellTab = { key: 'home' | 'sports' | 'orders' | 'community' | 'me'; href: string };

function matches(pathname: string, href: string): boolean {
  if (href === '/clubs') return pathname.startsWith('/clubs') || pathname.startsWith('/venues');
  if (href === '/') return pathname === '/';
  // not startsWith('/me'): that also matches /meet
  if (href === '/me') return pathname === '/me' || pathname.startsWith('/me/') || pathname.startsWith('/family') || pathname === '/login';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Shell({
  tabs,
  sports = [],
  services,
  signedIn,
  households,
  activeId,
  clubsOn = false,
  eventsOn = false,
  rankingsOn = false,
  children,
}: {
  tabs: ShellTab[];
  sports?: Sport[];
  services?: {court:boolean; coaching:boolean; mall:boolean; advisor:boolean};
  signedIn: boolean;
  households: HouseholdSummary[];
  activeId: string | null;
  clubsOn?: boolean;
  eventsOn?: boolean;
  rankingsOn?: boolean;
  children: ReactNode;
}) {
  const { t, locale } = useI18n();
  const en = locale === 'en';
  const menu = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  // Phones and tablets have no top navigation, and the five tabs hold none of these.
  const quick: Array<{ label: DictKey; href: string; on: boolean }> = [
    { label: 'bx.mine.title', href: '/bookings', on: signedIn },
    { label: 'nav.meet', href: '/meet', on: eventsOn },
    { label: 'ev.title', href: '/events', on: eventsOn },
    { label: 'rk.title', href: '/rank', on: rankingsOn },
    { label: 'nav.clubs', href: '/clubs', on: clubsOn },
    { label: 'games.mine', href: '/me/signups', on: eventsOn },
    { label: 'games.new', href: '/meet/new', on: eventsOn && clubsOn },
  ];
  const shown = quick.filter((q) => q.on);
  // the most specific entry wins: /meet/new is not also "约球"
  const here = shown.filter((q) => matches(pathname, q.href)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <>
      <a className="skip" href="#main">
        {t('skip')}
      </a>
      <header className="hy-top">
        <div className="hy-width hy-bar">
          <Link className="hy-logo" aria-current={pathname === '/' ? 'page' : undefined} href="/" aria-label={t('brand')}>
            <BrandMark size={37} />{t('brand')}
          </Link>
          <nav className="hy-nav" aria-label={t('nav.main')}>
            <details ref={menu} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
              onKeyDown={e => { if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus(); } }}>
              <summary aria-current={matches(pathname, '/sports') ? 'page' : undefined}>{en ? 'All sports' : '全部运动'}<IconChevronDown size={15}/></summary>
              <div className="hy-menu" onClick={() => { if (menu.current) menu.current.open = false; }}>
                {sports.map(s => <Link key={s.id} href={`/sports/${s.id}`}><SportIcon iconKey={s.iconKey} size={20}/>{sportName(s, locale)}{!s.open && <small>{t('sports.closed')}</small>}</Link>)}
                <Link href="/sports">{en?'Explore all sports':'查看所有运动'} →</Link>
              </div>
            </details>
            {([
              ['/mall', en ? 'Gear' : '装备', services?.mall===false],
              ['/court', t('bk.court.title'), services?.court===false], ['/services', en ? 'Coaches' : '约教练', services?.coaching===false],
              ['/meet', t('nav.meet'), !eventsOn], ['/events', t('ev.title'), !eventsOn],
              ['/rank', en ? 'Rankings' : '排行榜', !rankingsOn], ['/clubs', t('nav.clubs'), !clubsOn],
              ['/community', t('tab.community')], ['/bookings', t('bx.mine.title'), !signedIn],
            ] as [string,string,boolean?][]).map(([href, label, hidden]) => hidden ? null : <Link key={href} href={href} aria-current={matches(pathname, href) ? 'page' : undefined}>{label}</Link>)}
          </nav>
          <div className="hy-account">
            <Link href="/orders" title={t('tab.orders')} aria-label={t('tab.orders')}><IconOrders size={21}/></Link>
            <Link href="/notifications" title={t('channel.notifications')} aria-label={t('channel.notifications')}><IconBell size={21}/></Link>
            {signedIn ? <MemberSwitcher households={households} activeId={activeId} /> : <Link className="hy-login" href="/login">{t('login.submit')}</Link>}
            {signedIn && <Link className="hy-me" href="/me">{t('tab.me')}</Link>}
          </div>
        </div>
      </header>
      {shown.length > 0 && pathname !== '/' && !pathname.startsWith('/mall') ? (
        <nav className="quicknav" aria-label={t('play.quick')}>
          {shown.map((q) => (
            <Link key={q.href} href={q.href} className={q.href === here ? 'on' : undefined} aria-current={q.href === here ? 'page' : undefined}>
              {t(q.label)}
            </Link>
          ))}
        </nav>
      ) : null}
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer>
        <div className="wrap">
          <div>
            <b><BrandMark size={24} /> {t('brand')}</b>
            <br />
            {t('footer.slogan')}
          </div>
          <div>
            {t('footer.focus')}
            <br />
            {t('footer.later')}
          </div>
          <div>
            {services?.advisor!==false && <><Link href="/advisor">{t('fab.advisor')}</Link> · </>}<Link href="/soon/support">{t('fab.support')}</Link>
            <br />
            <LanguageToggle />
          </div>
        </div>
      </footer>
      <nav className="mnav" aria-label={t('nav.label')}>
        {tabs.map((tab) => {
          const current =
            tab.key === 'sports' ? pathname === '/sports' || pathname.startsWith('/sports/') : matches(pathname, tab.href);
          return (
            <Link key={tab.key} href={tab.href} className={current ? 'on' : undefined} aria-current={current ? 'page' : undefined}>
              <TabIcon name={tab.key as TabIconName} />
              <span>{t(`tab.${tab.key}`)}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
