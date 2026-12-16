import { EMPTY_CAPABILITIES, isModuleEnabled } from '@aiyundong/module-sdk';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { loadVenue, type Venue } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { common, type Locale } from '@/lib/i18n';
import { readLocale } from '@/lib/locale';
import { NoVenue } from './no-venue';

/** Every module page: 404 unless the capability is on, then the venue or an honest "no venue" state. */
export async function openModulePage(moduleId: string): Promise<{ locale: Locale; venue: Venue; blocked: null } | { locale: Locale; venue: null; blocked: ReactNode }> {
  const caps = await getCapabilities();
  if (!isModuleEnabled(moduleId, caps.ok ? caps.capabilities : EMPTY_CAPABILITIES)) notFound();
  const locale = await readLocale();
  const loaded = await loadVenue();
  if (!loaded.ok) return { locale, venue: null, blocked: <NoVenue locale={locale} reason={loaded.reason} /> };
  return { locale, venue: loaded.venue, blocked: null };
}

/** A read that failed: 403 is "your role cannot", anything else asks for a reload. */
export function LoadFailed({ locale, status }: { locale: Locale; status: number }) {
  const c = common(locale);
  const en = locale === 'en';
  return (
    <div className="sheet">
      <div className="empty">
        <b>{status === 403 ? c.noAccessTitle : en ? "Couldn't load this" : '加载失败'}</b>
        {status === 403 ? c.noAccess : en ? 'Check your network and reload the page.' : '请检查网络后刷新页面。'}
        {status === 403 ? null : <div><a className="btn" href="">{c.retry}</a></div>}
      </div>
    </div>
  );
}
