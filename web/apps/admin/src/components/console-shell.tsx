'use client';

import { brand, BrandMark } from '@aiyundong/config/brand';
import type { Locale } from '@aiyundong/ui';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { postAuth } from '@/lib/auth-client';
import { LOCALE_COOKIE } from '@/lib/cookies';
import { formatCountdown, remainingSeconds, SESSION_WARN_SECONDS } from '@/lib/countdown';

export function ConsoleShell({
  locale,
  nav,
  roleText,
  adminShort,
  exp,
  initialRemaining,
  modulesUnavailable,
  secureCookies,
  children,
}: {
  locale: Locale;
  nav: Array<{ href: string; label: string }>;
  roleText: string;
  adminShort: string;
  /** unix seconds from the access token, display only */
  exp: number;
  initialRemaining: number;
  modulesUnavailable: boolean;
  secureCookies: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const en = locale === 'en';
  const [remaining, setRemaining] = useState(initialRemaining);
  const dialogButton = useRef<HTMLAnchorElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const tick = () => setRemaining(remainingSeconds(exp, Date.now()));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [exp]);

  const ended = remaining <= 0;
  // Move focus into the expiry dialog, and hand it back if the session turns valid again (refresh).
  useEffect(() => {
    if (!ended) return;
    dialogButton.current?.focus();
    return () => lastFocus.current?.focus();
  }, [ended]);

  function toggleLocale() {
    const next = en ? 'zh-CN' : 'en';
    const secure = secureCookies ? '; Secure' : '';
    document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    router.refresh();
  }

  async function signOut() {
    await postAuth('/api/auth/logout');
    window.location.href = '/login';
  }

  const here = typeof window === 'undefined' ? pathname : `${pathname}${window.location.search}`;
  const loginAgain = `/login?reason=expired&next=${encodeURIComponent(here)}`;
  const warn = remaining <= SESSION_WARN_SECONDS;

  return (
    <>
      {/* `inert` takes the whole console out of focus and the accessibility tree behind the dialog. */}
      <div
        className="shell"
        inert={ended}
        onFocus={(e) => {
          lastFocus.current = e.target as HTMLElement;
        }}
      >
        <a className="skip" href="#main">
          {en ? 'Skip to main content' : '跳到主要内容'}
        </a>
        <header>
          <div className="wrap hb">
            <a className="logo" href="/" aria-label={en ? `${brand.en} dashboard` : `${brand.zh}工作台`}>
              <BrandMark size={32} />
              <span className="logo-name">{en ? brand.en : brand.zh}</span>
            </a>
            <span className="tag m console-tag">{en ? 'Platform' : '平台管理'}</span>
            <span className="sp" />
            <div className="mode" role="group" aria-label={en ? 'Language' : '语言'}>
              <button type="button" className={en ? undefined : 'on'} aria-pressed={!en} onClick={en ? toggleLocale : undefined}>
                中文
              </button>
              <button type="button" className={en ? 'on' : undefined} aria-pressed={en} onClick={en ? undefined : toggleLocale}>
                EN
              </button>
            </div>
            <div className="acct" title={adminShort}>
              <span className="av" aria-hidden>
                管
              </span>
              <span>
                <b>{roleText}</b>
                <span className={`session-chip num${warn ? ' warn' : ''}`}>
                  <span className="session-label">{en ? 'Session ends in' : '登录有效期'} </span>
                  {formatCountdown(remaining)}
                </span>
              </span>
            </div>
            <button type="button" className="btn o sm" onClick={signOut}>
              {en ? 'Sign out' : '退出登录'}
            </button>
          </div>
          <div className="nb">
            <div className="wrap">
              <nav className="nav" aria-label={en ? 'Main' : '主导航'}>
                {nav.map((item) => {
                  const current = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                  return (
                    <a key={item.href} href={item.href} className={current ? 'on' : undefined} aria-current={current ? 'page' : undefined}>
                      {item.label}
                    </a>
                  );
                })}
              </nav>
            </div>
          </div>
        </header>
        <main className="wrap main" id="main" tabIndex={-1}>
          {modulesUnavailable ? (
            <div className="notice notice-err" role="alert">
              <b>{en ? "Couldn't load the module list" : '无法加载模块列表'}</b>
              {en ? 'The backend is unavailable. Reload to try again.' : '后端暂不可用，刷新重试。'}
            </div>
          ) : null}
          {children}
        </main>
      </div>
      {ended ? (
        <div className="dialog-back">
          <div
            className="dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="expired-title"
            aria-describedby="expired-desc"
            onKeyDown={(e) => {
              if (e.key === 'Tab') e.preventDefault();
            }}
          >
            <h2 id="expired-title">{en ? 'Your session has ended' : '登录已过期'}</h2>
            <p id="expired-desc">{en ? 'Sign in again to continue.' : '请重新登录以继续。'}</p>
            <a ref={dialogButton} className="btn" href={loginAgain}>
              {en ? 'Sign in again' : '重新登录'}
            </a>
          </div>
        </div>
      ) : null}
    </>
  );
}
