import { cookiesAreSecure } from '@aiyundong/api-client/server';
import { EMPTY_CAPABILITIES, isModuleEnabled, visibleNav } from '@aiyundong/module-sdk';
import { pickText, type Locale } from '@aiyundong/ui';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { ConsoleShell } from '@/components/console-shell';
import { loadTenants, loadVenue } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { TENANT_COOKIE } from '@/lib/cookies';
import { readLocale } from '@/lib/locale';
import { pickTenant } from '@/lib/tenant';
import { merchantModules } from '@/modules/register';

function shellNav(locale: Locale, labels: Array<{ href: string; label: { 'zh-CN': string; en: string } }>) {
  return [
    { href: '/', label: locale === 'en' ? 'Dashboard' : '工作台' },
    ...labels.map((item) => ({ href: item.href, label: pickText(locale, item.label) })),
  ];
}

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const locale = await readLocale();
  const loaded = await getCapabilities();
  const capabilities = loaded.ok ? loaded.capabilities : EMPTY_CAPABILITIES;
  const venue = await loadVenue();
  const tenants = await loadTenants();
  const active = tenants.ok ? pickTenant(tenants.tenants, (await cookies()).get(TENANT_COOKIE)?.value) : undefined;
  return (
    <div data-ayd-tenant={venue.ok ? venue.venue.tenantId : undefined} style={{ display: 'contents' }}>
      <ConsoleShell
        locale={locale}
        nav={shellNav(
          locale,
          // Coaches have no access to the front desk, so do not offer them the page.
          visibleNav(merchantModules(), capabilities).filter((item) => !(venue.ok && venue.venue.role === 'coach' && item.href === '/front-desk')),
        )}
        modulesUnavailable={!loaded.ok}
        venueName={venue.ok ? venue.venue.tenantName : null}
        venueSub={venue.ok ? venue.venue.locationName : null}
        tenants={tenants.ok ? tenants.tenants : []}
        activeTenantId={active?.id ?? null}
        secureCookies={cookiesAreSecure()}
        alertsOn={venue.ok && ['owner', 'manager', 'front_desk'].includes(venue.venue.role) && isModuleEnabled('booking-notices', capabilities)}
      >
        {children}
      </ConsoleShell>
    </div>
  );
}
