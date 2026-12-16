import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { ServerError } from '@/components/server-error';
import { Banner } from '@/components/ui';
import { requireSession } from '@/lib/guard';
import { loadMember } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { isUuid } from '@/lib/uuid';
import { BodyForm } from '@/modules/profiles/components/body-form';
import { HistoryTable } from '@/modules/profiles/components/history-table';
import { ageGroupOf, footToNumber } from '@/modules/profiles/lib/body';

export const generateMetadata = pageTitle('body.title');

export default async function BodyPage({ params }: { params: Promise<{ memberId: string }> }) {
  const { memberId } = await params;
  if (!isUuid(memberId)) notFound();
  const { t } = await getI18n();
  const member = await loadMember(memberId);
  requireSession(member, `/family/members/${memberId}/body`);
  if (!member.ok) {
    if (member.status === 403) return <NoAccess />;
    if (member.status === 404) notFound();
    return <div className="wrap page-end"><ServerError error={member.error} /></div>;
  }
  const m = member.data;
  const back = <Link href={`/family/members/${m.id}`} className="backlink">{m.name}</Link>;
  if (m.status === 'pending_consent') {
    // No child data is collected before guardian consent (R15): no form, only the way forward.
    return (
      <div className="wrap page-narrow page-end">
        {back}
        <header className="pagehead"><h1 className="h1">{t('body.title')}</h1></header>
        <Banner tone="warn" action={<Link href={`/family/members/${m.id}/consent`} className="btn sm">{t('member.pendingBanner.cta')}</Link>}>
          {t('member.pendingBanner', { name: m.name })}
        </Banner>
      </div>
    );
  }
  return (
    <div className="wrap page-end">
      {back}
      <header className="pagehead"><h1 className="h1">{t('body.title')}</h1></header>
      <div className="split">
        <section className="sec" aria-labelledby="bf-h">
          <h2 id="bf-h" className="sectionhead">{t('body.edit')}</h2>
          <BodyForm memberId={m.id} ageGroup={ageGroupOf(m.age)} current={{ height: m.body.h, weight: m.body.wt, foot: footToNumber(m.body.foot) }} />
        </section>
        <section className="sec" aria-labelledby="hist-h">
          <h2 id="hist-h" className="sectionhead">{t('body.history')}</h2>
          <div className="histgrid">
            <HistoryTable caption={t('body.height').replace(/（.*）|\(.*\)/, '').trim()} unit={t('common.cm')} points={m.hist.height} t={t} />
            <HistoryTable caption={t('body.weight').replace(/（.*）|\(.*\)/, '').trim()} unit={t('common.kg')} points={m.hist.weight} t={t} />
            <HistoryTable caption={t('body.foot').replace(/（.*）|\(.*\)/, '').trim()} unit={t('common.cm')} points={m.hist.foot} t={t} />
          </div>
        </section>
      </div>
    </div>
  );
}
