import { brand } from '@aiyundong/config/brand';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/components/i18n-provider';
import { Pwa } from '@/components/pwa';
import { dictFor, getI18n } from '@/lib/i18n/server';
import './demo.css';
import './globals.css';
import './pwa.css';

export const metadata: Metadata = {
  title: { default: brand.zh, template: `%s · ${brand.zh}` },
  description: '一个账号，管好全家的运动。击剑与羽毛球。',
  appleWebApp: { capable: true, title: brand.zh, statusBarStyle: 'default' },
  // iOS before 16.4 reads only the prefixed name.
  other: { 'apple-mobile-web-app-capable': 'yes' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#FFFFFF' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { locale } = await getI18n();
  // Reading the nonce header opts the tree into dynamic rendering so Next stamps it on its scripts.
  await headers();
  return (
    <html lang={locale}>
      <body>
        <I18nProvider locale={locale} dict={dictFor(locale)}>
          {children}
          <Pwa />
        </I18nProvider>
      </body>
    </html>
  );
}
