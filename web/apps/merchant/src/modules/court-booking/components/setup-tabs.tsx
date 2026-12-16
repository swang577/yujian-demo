import Link from 'next/link';
import type { Locale } from '@/lib/i18n';
import { cbt } from '../messages';

const TABS = [
  { href: '/court-booking/setup', key: 'tabPrice' },
  { href: '/court-booking/setup/location', key: 'tabLocation' },
  { href: '/court-booking/setup/rules', key: 'tabRules' },
  { href: '/court-booking/setup/staff', key: 'tabStaff' },
] as const;

export function SetupTabs({ locale, active, loc }: { locale: Locale; active: (typeof TABS)[number]['href']; loc?: string }) {
  const t = cbt(locale);
  return (
    <nav className="tabs" aria-label={t.tabsLabel}>
      {TABS.map((tab) => (
        <Link key={tab.href} href={loc && tab.key !== 'tabStaff' ? `${tab.href}?loc=${loc}` : tab.href} aria-current={tab.href === active ? 'page' : undefined}>
          {t[tab.key]}
        </Link>
      ))}
    </nav>
  );
}
