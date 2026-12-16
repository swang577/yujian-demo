'use client';

import { Result } from 'antd';
import type { Locale } from './types';

export function UnderConstruction({ locale, title }: { locale: Locale; title: string }) {
  return (
    <Result status="info" title={title} subTitle={locale === 'en' ? 'Under construction' : '建设中'} />
  );
}
