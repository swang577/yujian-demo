'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { translateWith, type DictKey, type Locale, type Translate } from '@/lib/i18n';

type Ctx = { locale: Locale; t: Translate };
const I18nContext = createContext<Ctx | null>(null);

/** The server passes only the active dictionary, so the other language never ships to the browser. */
export function I18nProvider({ locale, dict, children }: { locale: Locale; dict: Record<DictKey, string>; children: ReactNode }) {
  const value = useMemo(() => ({ locale, t: translateWith(dict) }), [locale, dict]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): Ctx {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n outside I18nProvider');
  return ctx;
}
