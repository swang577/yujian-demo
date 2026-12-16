'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { routePost } from '@/lib/client-api';
import { IconGlobe } from './icons';
import { useI18n } from './i18n-provider';

export function LanguageToggle() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function switchTo() {
    setBusy(true);
    const next = locale === 'en' ? 'zh-CN' : 'en';
    const r = await routePost('/api/locale', { locale: next });
    setBusy(false);
    if (r.ok) router.refresh();
  }
  return (
    <button type="button" className="iconbtn langbtn" onClick={switchTo} disabled={busy} aria-label={t('lang.label')} lang={locale === 'en' ? 'zh-CN' : 'en'}>
      <IconGlobe size={20} />
      <span>{t('lang.toggle')}</span>
    </button>
  );
}
