import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { EmptyState } from '@/components/ui';
import { requireSession } from '@/lib/guard';
import { loadCapabilities, loadHouseholds } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { MemberForm } from '@/modules/profiles/components/member-form';
import { moduleOn } from '@/modules/register';
import { isUuid } from '@/lib/uuid';

export const generateMetadata = pageTitle('member.new');

export default async function NewMemberPage({ searchParams }: { searchParams: Promise<{ household?: string }> }) {
  const { t } = await getI18n();
  const { household } = await searchParams;
  const [households, caps] = await Promise.all([loadHouseholds(), loadCapabilities()]);
  requireSession(households, '/family/members/new');
  if (!moduleOn(caps, 'profiles') || !moduleOn(caps, 'consent')) {
    return <div className="wrap page-narrow page-end"><EmptyState title={t('family.unavailable')} body={t('family.unavailable.hint')} /></div>;
  }
  if (!households.ok) return <div className="wrap page-end"><ServerError error={households.error} /></div>;
  const initial = isUuid(household) && households.data.some((h) => h.id === household) ? household : undefined;
  return (
    <div className="wrap page-narrow page-end">
      <Link href="/family" className="backlink">{t('member.back')}</Link>
      <header className="pagehead"><h1 className="h1">{t('member.new')}</h1></header>
      {households.data.length === 0 ? (
        <EmptyState title={t('family.empty')} action={<Link href="/family" className="btn">{t('family.createHousehold')}</Link>} />
      ) : (
        <MemberForm households={households.data} initialHouseholdId={initial} />
      )}
    </div>
  );
}
