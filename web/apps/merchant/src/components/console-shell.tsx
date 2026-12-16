'use client';

import { brand, BrandMark } from '@aiyundong/config/brand';
import type { Locale } from '@aiyundong/ui';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { CSRF_COOKIE, LOCALE_COOKIE } from '@/lib/cookies';
import type { TenantInfo } from '@/lib/tenant';
import { AlertBell } from '@/modules/alerts/components/alert-bell';
import { TenantSwitcher } from '@/modules/tenancy/components/tenant-switcher';

function readCookie(name: string): string {
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : '';
}

export function ConsoleShell({
  locale,
  nav,
  venueName,
  venueSub,
  tenants,
  activeTenantId,
  secureCookies,
  alertsOn,
  children,
}: {
  locale: Locale;
  nav: Array<{ href: string; label: string }>;
  modulesUnavailable?: boolean;
  venueName: string | null;
  venueSub: string | null;
  tenants: TenantInfo[];
  activeTenantId: string | null;
  secureCookies: boolean;
  alertsOn?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const en = locale === 'en';

  function toggleLocale() {
    const next = en ? 'zh-CN' : 'en';
    const secure = secureCookies ? '; Secure' : '';
    document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    router.refresh();
  }

  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST', headers: { 'x-csrf-token': readCookie(CSRF_COOKIE) } });
    window.location.href = '/login';
  }

  return (
    <>
      <header className="site-header">
        <div className="wrap-x hb">
          <a className="logo" href="/">
            <BrandMark size={32} />
            {en ? brand.en : brand.zh}
            <small>{en ? 'Merchant' : '商户'}</small>
          </a>
          <TenantSwitcher
            locale={locale}
            tenants={tenants}
            activeId={activeTenantId}
            venueName={venueName}
            venueSub={venueSub}
            // a detail page belongs to the old tenant: go back to its section root
            onSwitched={() => {
              const [, section, detail] = pathname.split('/');
              if (section === 'scheduling' && detail) router.push('/scheduling');
            }}
          />
          <div className="acct">
            {alertsOn ? <AlertBell key={activeTenantId ?? 'none'} locale={locale} /> : null}
            {[
              ['/inbox', en ? 'Inbox' : '消息'],
              ['/business', en ? 'Business' : '商户资料'],
              ['/account', en ? 'Account' : '账号'],
            ].map(([href, label]) => (
              <a key={href} href={href} aria-current={pathname.startsWith(href!) ? 'page' : undefined}>{label}</a>
            ))}
            <button type="button" onClick={toggleLocale}>
              {en ? '中文' : 'English'}
            </button>
            <button type="button" onClick={signOut}>
              {en ? 'Sign out' : '退出登录'}
            </button>
          </div>
        </div>
        <div className="nb">
          <nav className="wrap-x nav" aria-label={en ? 'Main' : '主导航'}>
            {nav.map((item) => (
              <a
                key={item.href}
                href={item.href}
                aria-current={(item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)) ? 'page' : undefined}
              >
                {item.label}
              </a>
            ))}
          </nav>
        </div>
      </header>
      {/* remount on tenant change so client state never carries over */}
      <main className="main" key={activeTenantId ?? 'none'}>{children}</main>
    </>
  );
}
