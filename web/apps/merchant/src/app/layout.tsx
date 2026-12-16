import { brand } from '@aiyundong/config/brand';
import { AntdRegistry } from '@ant-design/nextjs-registry';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { readLocale } from '@/lib/locale';
import { AppProviders } from './providers';
import 'antd/dist/reset.css';
import './globals.css';

export const metadata: Metadata = {
  title: `${brand.zh} · 商户`,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await readLocale();
  const nonce = (await headers()).get('x-nonce') ?? '';
  return (
    <html lang={locale}>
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
