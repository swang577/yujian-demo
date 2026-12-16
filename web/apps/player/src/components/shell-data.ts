import 'server-only';
import { loadActiveMemberId, loadCapabilities, loadHouseholds, loadMe } from '@/lib/data';
import type { HouseholdSummary } from '@/modules/profiles/lib/types';
import { moduleOn } from '@/modules/register';

export type ShellData = {
  signedIn: boolean;
  households: HouseholdSummary[];
  activeId: string | null;
  tint: 'fencing' | 'badminton' | 'none';
  familyOn: boolean;
  clubsOn: boolean;
  eventsOn: boolean;
  rankingsOn: boolean;
};

/** Everything the chrome needs, in one cached read per request. */
export async function loadShellData(): Promise<ShellData> {
  const me = await loadMe();
  const caps = await loadCapabilities();
  const familyOn = moduleOn(caps, 'profiles') && moduleOn(caps, 'consent');
  const clubsOn = moduleOn(caps, 'clubs');
  const eventsOn = moduleOn(caps, 'events');
  const rankingsOn = moduleOn(caps, 'rankings');
  if (!me.ok) return { signedIn: false, households: [], activeId: null, tint: 'none', familyOn, clubsOn, eventsOn, rankingsOn };
  const households = await loadHouseholds();
  const list = households.ok ? households.data : [];
  const activeId = familyOn ? await loadActiveMemberId() : null;
  const active = list.flatMap((h) => h.members).find((m) => m.id === activeId);
  const tint = active?.sport === 'fencing' || active?.sport === 'badminton' ? active.sport : 'none';
  return { signedIn: true, households: list, activeId, tint, familyOn, clubsOn, eventsOn, rankingsOn };
}
