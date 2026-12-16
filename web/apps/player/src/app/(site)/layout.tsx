import { loadCapabilities, loadSports } from '@/lib/data';
import './hybrid.css';
import type { ReactNode } from 'react';
import { Shell, type ShellTab } from '@/components/shell';
import { loadShellData } from '@/components/shell-data';
import { ensurePlayerModules, moduleOn, tabHref, type Tab } from '@/modules/register';

export default async function SiteLayout({ children }: { children: ReactNode }) {
  ensurePlayerModules();
  const [data, sports, caps] = await Promise.all([loadShellData(), loadSports(),loadCapabilities()]);
  const services = {
    court:moduleOn(caps,'court-booking'),
    coaching:moduleOn(caps,'coaching') || moduleOn(caps,'classes'),
    mall:moduleOn(caps,'gear-catalog'),
    advisor:moduleOn(caps,'ai-advisor')
  };
  const keys: Tab[] = ['home', 'sports', 'orders', 'community', 'me'];
  const tabs: ShellTab[] = keys.map((key) => ({ key, href: tabHref(key) }));
  return (
    <Shell services={services} sports={sports.ok ? sports.data : []} tabs={tabs} signedIn={data.signedIn} households={data.households} activeId={data.activeId} clubsOn={data.clubsOn} eventsOn={data.eventsOn} rankingsOn={data.rankingsOn}>
      {children}
    </Shell>
  );
}
