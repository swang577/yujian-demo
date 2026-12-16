'use client';

import { themeConfig, type Locale } from '@aiyundong/ui';
import { ConfigProvider } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';
import type { ReactNode } from 'react';

export function AppProviders({ locale, nonce, children }: { locale: Locale; nonce: string; children: ReactNode }) {
  return (
    <ConfigProvider
      locale={locale === 'en' ? enUS : zhCN}
      theme={{
        ...themeConfig,
        token: { ...themeConfig.token, colorPrimary: '#CC2620', colorInfo: '#CC2620', colorLink: '#CC2620', borderRadius: 8 },
      }}
      csp={{ nonce }}
    >
      {children}
    </ConfigProvider>
  );
}
