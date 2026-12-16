import { CommAdvisor } from '@/components/comm-advisor';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import type { Disclosure } from '@/lib/comm-types';
import { loadViewer } from '@/lib/svc-data';

export const generateMetadata = pageTitle('comm.ai.title');

export default async function AdvisorPage() {
  await getI18n();
  const viewer = await loadViewer('/advisor');
  const disclosure = viewer.signedIn ? await serverGet<Disclosure>('ai-advisor/disclosure') : null;
  return <CommAdvisor signedIn={viewer.signedIn} activeMemberId={viewer.activeMemberId} disclosure={disclosure?.ok ? disclosure.data : null} />;
}
