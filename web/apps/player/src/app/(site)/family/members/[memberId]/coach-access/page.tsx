import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { ServerError } from '@/components/server-error';
import { Banner } from '@/components/ui';
import { requireSession } from '@/lib/guard';
import { loadMember, loadSports } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { isUuid } from '@/lib/uuid';
import { GrantPanel } from '@/modules/profiles/components/grant-panel';

export const generateMetadata = pageTitle('grant.title');

export default async function CoachAccessPage({ params }: { params: Promise<{ memberId: string }> }) {
  const { memberId } = await params;
  if (!isUuid(memberId)) notFound();
  const { t, locale } = await getI18n();
  const [member, sports] = await Promise.all([loadMember(memberId), loadSports()]);
  requireSession(member, `/family/members/${memberId}/coach-access`);
  if (!member.ok) {
    if (member.status === 403) return <NoAccess />;
    if (member.status === 404) notFound();
    return <div className="wrap page-end"><ServerError error={member.error} /></div>;
  }
  const m = member.data;
  const open = (sports.ok ? sports.data : []).filter((s) => s.open).map((s) => ({ id: s.id, name: locale === 'en' ? s.nameEn : s.nameZh }));
  return (
    <div className="wrap page-end">
      <Link href={`/family/members/${m.id}`} className="backlink">{m.name}</Link>
      <header className="pagehead"><h1 className="h1">{t('grant.title')}</h1></header>
      {m.status === 'pending_consent' ? (
        <Banner tone="warn" action={<Link href={`/family/members/${m.id}/consent`} className="btn sm">{t('member.pendingBanner.cta')}</Link>}>
          {t('member.pendingBanner', { name: m.name })}
        </Banner>
      ) : (
        <GrantPanel memberId={m.id} memberName={m.name} sports={open} />
      )}
    </div>
  );
}
