'use client';

import { Layout, Menu } from 'antd';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { LanguageToggle } from './language-toggle';
import { brandColor } from './theme';
import type { Locale } from './types';

const { Content, Header, Sider } = Layout;

export function AppShell({
  locale,
  brand,
  nav,
  headerExtra,
  onToggleLocale,
  children,
}: {
  locale: Locale;
  brand: string;
  nav: Array<{ href: string; label: string }>;
  headerExtra?: ReactNode;
  onToggleLocale: () => void;
  children: ReactNode;
}) {
  const pathname = usePathname();
  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider width={220} theme="light" style={{ borderRight: '1px solid #f0f0f0' }}>
        <div style={{ padding: '20px 16px', fontWeight: 600, color: brandColor }}>{brand}</div>
        <Menu
          mode="inline"
          selectedKeys={[pathname]}
          items={nav.map((item) => ({
            key: item.href,
            label: <a href={item.href}>{item.label}</a>,
          }))}
        />
      </Sider>
      <Layout>
        <Header
          style={{
            background: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 12,
            paddingInline: 20,
            borderBottom: '1px solid #f0f0f0',
          }}
        >
          {headerExtra}
          <LanguageToggle locale={locale} onToggle={onToggleLocale} />
        </Header>
        <Content style={{ margin: 24 }}>{children}</Content>
      </Layout>
    </Layout>
  );
}
