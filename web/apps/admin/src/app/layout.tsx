import { brand } from '@aiyundong/config/brand';
import { AntdRegistry } from '@ant-design/nextjs-registry';
import type { Metadata } from 'next';
import { Barlow_Condensed, Noto_Sans_SC } from 'next/font/google';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { readLocale } from '@/lib/locale';
import { AppProviders } from './providers';
import 'antd/dist/reset.css';
import './globals.css';

// Self-hosted at build time (the CSP allows only same-origin fonts).
const sans = Noto_Sans_SC({ weight: ['400', '500', '700', '900'], preload: false, variable: '--font-sans' });
const condensed = Barlow_Condensed({ weight: ['500', '600', '700'], subsets: ['latin'], variable: '--font-num' });

export const metadata: Metadata = {
  title: `${brand.zh} · 平台管理`,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await readLocale();
  const nonce = (await headers()).get('x-nonce') ?? '';
  return (
    <html lang={locale} className={`${sans.variable} ${condensed.variable}`}>
      <body>
        <AntdRegistry>
          <AppProviders locale={locale} nonce={nonce}>
            {children}
          </AppProviders>
        </AntdRegistry>
      </body>
    </html>
  );
}
