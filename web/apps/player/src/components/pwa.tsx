'use client';

import { brand } from '@aiyundong/config/brand';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useI18n } from './i18n-provider';

const DISMISSED = 'ayd_player_install_dismissed';

type InstallEvent = Event & { prompt(): Promise<unknown> };

function dismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED) === '1';
  } catch {
    return false;
  }
}

/** Registers the service worker and offers "add to home screen" on phones, on the home and me pages. */
export function Pwa() {
  const { locale } = useI18n();
  const pathname = usePathname();
  const [install, setInstall] = useState<InstallEvent | null>(null);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    // Absent over plain http on anything but localhost.
    navigator.serviceWorker?.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});

    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
    if (standalone || dismissed()) return;
    // WeChat's in-app browser has no "add to home screen".
    const ua = navigator.userAgent;
    const hint = window.setTimeout(() => setIos(/iPhone|iPad|iPod/.test(ua) && !/MicroMessenger/.test(ua)), 1000);

    const offer = (event: Event) => {
      if (!window.matchMedia?.('(max-width: 860px)').matches) return;
      event.preventDefault();
      setInstall(event as InstallEvent);
    };
    const done = () => setInstall(null);
    window.addEventListener('beforeinstallprompt', offer);
    window.addEventListener('appinstalled', done);
    return () => {
      window.clearTimeout(hint);
      window.removeEventListener('beforeinstallprompt', offer);
      window.removeEventListener('appinstalled', done);
    };
  }, []);

  if (!(install || ios) || (pathname !== '/' && pathname !== '/me')) return null;

  const en = locale === 'en';
  const close = () => {
    setInstall(null);
    setIos(false);
    try {
      localStorage.setItem(DISMISSED, '1');
    } catch {
      // private mode: the hint returns next visit
    }
  };
  return (
    <aside className="install-hint" aria-label={en ? 'Install the app' : '安装应用'}>
      <p>
        {install
          ? en ? `Add ${brand.en} to your home screen` : `把${brand.zh}添加到桌面，打开更快`
          : en ? 'Install: Share → Add to Home Screen' : '安装到手机：分享 → 添加到主屏幕'}
      </p>
      {install ? (
        <button type="button" className="install-go" onClick={() => { void install.prompt(); setInstall(null); }}>
          {en ? 'Install' : '安装'}
        </button>
      ) : null}
      <button type="button" className="install-close" aria-label={en ? 'Dismiss' : '关闭'} onClick={close}>
        ×
      </button>
    </aside>
  );
}
