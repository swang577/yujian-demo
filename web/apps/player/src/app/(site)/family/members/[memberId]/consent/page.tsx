import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { ServerError } from '@/components/server-error';
import { requireSession } from '@/lib/guard';
import { loadCurrentDocuments, loadMember } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { isUuid } from '@/lib/uuid';
import { serverGet } from '@/lib/server-fetch';
import { formatDate } from '@/lib/time';
import { ConsentPanel } from '@/modules/consent/components/consent-panel';
import { childrenPrivacyVersion } from '@/modules/consent/lib/types';

export const generateMetadata = pageTitle('consent.title');

export default async function ConsentPage({ params }: { params: Promise<{ memberId: string }> }) {
  const { memberId } = await params;
  if (!isUuid(memberId)) notFound();
  const { t, locale } = await getI18n();
  const [member, docs] = await Promise.all([loadMember(memberId), loadCurrentDocuments()]);
  requireSession(member, `/family/members/${memberId}/consent`);
  if (!member.ok) {
    if (member.status === 403) return <NoAccess />;
    if (member.status === 404) notFound();
    return <div className="wrap page-end"><ServerError error={member.error} /></div>;
  }
  const m = member.data;
  // Only the guardian who recorded it gets a time back; other flags on this endpoint are not shown (gap G12).
  const flags = await serverGet<{ guardianConsentAt?: string | null }>(`consent/members/${m.id}/flags`);
  const guardianAt = flags.ok ? (flags.data.guardianConsentAt ?? null) : null;
  return (
    <div className="wrap page-narrow page-end">
      <Link href={`/family/members/${m.id}`} className="backlink">{m.name}</Link>
      <header className="pagehead">
        <h1 className="h1">{t('consent.title')}</h1>
        <p className="lede">{m.name}</p>
      </header>
      {guardianAt ? <p className="tip">{t('p4.consent.guardianAt', { date: formatDate(guardianAt, locale) })}</p> : null}
      <ConsentPanel member={{ id: m.id, name: m.name, status: m.status }} version={docs.ok ? childrenPrivacyVersion(docs.data) : null} docsError={!docs.ok} />
    </div>
  );
}
