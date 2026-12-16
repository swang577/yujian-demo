import { EMPTY_CAPABILITIES } from '@aiyundong/module-sdk';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { ConsoleShell } from '@/components/console-shell';
import { cookiesAreSecure } from '@/lib/cookie-util';
import { getCapabilities } from '@/lib/capabilities';
import { readLocale } from '@/lib/locale';
import { CURRENT_PATH_HEADER } from '@/lib/cookies';
import { loginUrl } from '@/lib/login-url';
import { consoleNav } from '@/lib/nav';
import { roleLabel } from '@/lib/roles';
import { remainingSeconds } from '@/lib/countdown';
import { readSession } from '@/lib/session';
import { adminModules } from '@/modules/register';

export const dynamic = 'force-dynamic';

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const session = await readSession();
  if (!session) {
    redirect(loginUrl('expired', (await headers()).get(CURRENT_PATH_HEADER)));
  }
  const locale = await readLocale();
  const loaded = await getCapabilities();
  const capabilities = loaded.ok ? loaded.capabilities : EMPTY_CAPABILITIES;
  const items = consoleNav(adminModules(), capabilities, session.roles, locale);
  const nav = [{ href: '/', label: locale === 'en' ? 'Dashboard' : '工作台' }, ...items];
  return (
    <ConsoleShell
      locale={locale}
      nav={nav}
      roleText={roleLabel(session.roles, locale)}
      adminShort={session.adminId.slice(0, 8)}
      exp={session.exp}
      initialRemaining={remainingSeconds(session.exp)}
      modulesUnavailable={!loaded.ok}
      secureCookies={cookiesAreSecure()}
    >
      {children}
    </ConsoleShell>
  );
}
