'use client';

import { Button } from 'antd';
import type { Locale } from './types';

export function LanguageToggle({ locale, onToggle }: { locale: Locale; onToggle: () => void }) {
  return (
    <Button
      type="text"
      onClick={onToggle}
      aria-label={locale === 'en' ? 'Switch to Chinese' : '切换到英文'}
    >
      {locale === 'en' ? '中文' : 'EN'}
    </Button>
  );
}
