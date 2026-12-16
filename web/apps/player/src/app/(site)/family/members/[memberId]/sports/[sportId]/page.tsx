import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { ServerError } from '@/components/server-error';
import { Banner } from '@/components/ui';
import { requireSession } from '@/lib/guard';
import { loadMember, loadSchema, loadSport, loadSportProfile } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { isUuid } from '@/lib/uuid';
import { BadmintonForm } from '@/modules/profiles/components/badminton-form';
import { FencingForm } from '@/modules/profiles/components/fencing-form';
import { sportName } from '@/modules/sports/components/sport-band';

export const generateMetadata = pageTitle('sport.profile');

export default async function SportProfilePage({ params }: { params: Promise<{ memberId: string; sportId: string }> }) {
  const { memberId, sportId } = await params;
  if (!isUuid(memberId) || !/^[a-z][a-z0-9-]{0,31}$/.test(sportId)) notFound();
  const { t, locale } = await getI18n();
  const [member, sport] = await Promise.all([loadMember(memberId), loadSport(sportId)]);
  requireSession(member, `/family/members/${memberId}/sports/${sportId}`);
  if (!member.ok) {
    if (member.status === 403) return <NoAccess />;
    if (member.status === 404) notFound();
    return <div className="wrap page-end"><ServerError error={member.error} /></div>;
  }
  if (!sport.ok) {
    if (sport.status === 404) notFound();
    return <div className="wrap page-end"><ServerError error={sport.error} /></div>;
  }
  // R34: a closed sport never gets a profile form, only its guide.
  if (!sport.data.open) redirect(`/sports/${sportId}`);
  const m = member.data;
  const back = <Link href={`/family/members/${m.id}`} className="backlink">{m.name}</Link>;
  const name = sportName(sport.data, locale);

  if (m.status === 'pending_consent') {
    return (
      <div className="wrap page-narrow page-end">
        {back}
        <header className="pagehead"><h1 className="h1">{name}</h1></header>
        <Banner tone="warn" action={<Link href={`/family/members/${m.id}/consent`} className="btn sm">{t('member.pendingBanner.cta')}</Link>}>
          {t('member.pendingBanner', { name: m.name })}
        </Banner>
      </div>
    );
  }
  if (sportId !== 'fencing' && sportId !== 'badminton') notFound();

  const [existing, schema] = await Promise.all([loadSportProfile(m.id, sportId), loadSchema(sportId)]);
  const required = schema.ok ? schema.data.required : [];
  const initial = existing.ok && existing.data ? existing.data.sportProfile : null;
  const tone = sportId === 'fencing' ? 'navy' : 'green';

  return (
    <div className="wrap page-narrow page-end">
      {back}
      <header className={`sporthead sporthead-${tone} sporthead-compact`}>
        <span className="court-lines" aria-hidden="true" />
        <h1 className="sporthead-title">{name} · {m.name}</h1>
      </header>
      {!schema.ok ? <ServerError error={schema.error} /> : null}
      {existing.ok && existing.data?.schemaValid === false ? <Banner tone="warn">{t('sport.schemaStale')}</Banner> : null}
      <div className="sec">
        {sportId === 'fencing' ? (
          <FencingForm memberId={m.id} initial={initial} schemaRequired={required} />
        ) : (
          <BadmintonForm memberId={m.id} initial={initial} schemaRequired={required} apiLabels={sport.data.levels?.[0]?.labels} />
        )}
      </div>
    </div>
  );
}
