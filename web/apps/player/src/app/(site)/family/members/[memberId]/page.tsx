import Link from 'next/link';
import { notFound } from 'next/navigation';
import { IconChevronRight, IconKey, IconRuler, SportIcon } from '@/components/icons';
import { NoAccess } from '@/components/no-access';
import { ServerError } from '@/components/server-error';
import { Banner, Chip } from '@/components/ui';
import { requireSession } from '@/lib/guard';
import { loadCapabilities, loadMember, loadSportProfile, loadSports } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import type { DictKey } from '@/lib/i18n';
import { isUuid } from '@/lib/uuid';
import { MemberDetails } from '@/modules/profiles/components/member-details';
import { footToNumber } from '@/modules/profiles/lib/body';
import { sportSummaryRows } from '@/modules/profiles/lib/summary';
import { moduleOn } from '@/modules/register';

const BODY_SOURCES = ['guardian_entered', 'store_measured', 'device_sync', 'coach_measured', 'booking_history'];

export const generateMetadata = pageTitle('member.overview');

export default async function MemberPage({ params }: { params: Promise<{ memberId: string }> }) {
  const { memberId } = await params;
  if (!isUuid(memberId)) notFound();
  const { t, locale } = await getI18n();
  const [member, caps, sports] = await Promise.all([loadMember(memberId), loadCapabilities(), loadSports()]);
  requireSession(member, `/family/members/${memberId}`);
  if (!member.ok) {
    if (member.status === 403) return <NoAccess />;
    if (member.status === 404) notFound();
    return <div className="wrap page-end"><ServerError error={member.error} /></div>;
  }
  if (!moduleOn(caps, 'profiles')) notFound();
  const m = member.data;
  const pending = m.status === 'pending_consent';
  const openSports = sports.ok ? sports.data.filter((s) => s.open) : [];
  const profiles = pending ? [] : await Promise.all(openSports.map((s) => loadSportProfile(m.id, s.id)));
  const foot = footToNumber(m.body.foot);
  const sourceKey = m.src.find((s) => ['height', 'weight', 'foot'].includes(s.field))?.source;
  const sourceLabel = sourceKey && BODY_SOURCES.includes(sourceKey) ? t(`body.source.${sourceKey}` as DictKey) : null;

  return (
    <div className="wrap page-end">
      <Link href="/family" className="backlink">{t('member.back')}</Link>
      <header className={`memberhead${m.sport ? ` memberhead-${m.sport}` : ''}`}>
        <span className="court-lines" aria-hidden="true" />
        <h1 className="memberhead-name">{m.name}</h1>
        <p className="memberhead-meta">
          {m.who === 'self' ? t('member.self') : t('member.child')} · {t('member.age', { n: m.age })}
        </p>
        <Chip tone={pending ? 'warn' : 'ok'}>{pending ? t('member.status.pending') : t('member.status.active')}</Chip>
      </header>

      {pending ? (
        <Banner tone="warn" action={<Link href={`/family/members/${m.id}/consent`} className="btn sm">{t('member.pendingBanner.cta')}</Link>}>
          {t('member.pendingBanner', { name: m.name })}
        </Banner>
      ) : null}

      <div className="memberbody">
        <section className="sec" aria-labelledby="id-h">
          <h2 id="id-h" className="sectionhead">{t('member.identity')}</h2>
          <MemberDetails member={m} />
        </section>

        {!pending ? (
          <>
            <section className="sec" aria-labelledby="body-h">
              <h2 id="body-h" className="sectionhead">{t('body.title')}</h2>
              <dl className="facts facts-big">
                <div><dt>{t('body.height').replace(/（.*）|\(.*\)/, '').trim()}</dt><dd className="num">{m.body.h !== null ? <>{m.body.h}<small> {t('common.cm')}</small></> : <span className="muted">{t('body.none')}</span>}</dd></div>
                <div><dt>{t('body.weight').replace(/（.*）|\(.*\)/, '').trim()}</dt><dd className="num">{m.body.wt !== null ? <>{m.body.wt}<small> {t('common.kg')}</small></> : <span className="muted">{t('body.none')}</span>}</dd></div>
                <div><dt>{t('body.foot').replace(/（.*）|\(.*\)/, '').trim()}</dt><dd className="num">{foot !== null ? <>{foot}<small> {t('common.cm')}</small></> : <span className="muted">{t('body.none')}</span>}</dd></div>
              </dl>
              {sourceLabel ? <p className="row-meta">{t('body.source')}: {sourceLabel}</p> : null}
              <Link href={`/family/members/${m.id}/body`} className="btn o">
                <IconRuler size={18} />
                {t('body.edit')}
              </Link>
            </section>

            <section className="sec panel-wide" aria-labelledby="sp-h">
              <h2 id="sp-h" className="sectionhead">{t('sport.profile')}</h2>
              <div className="sportcards">
                {openSports.map((s, i) => {
                  const p = profiles[i];
                  const profile = p?.ok ? p.data : null;
                  const rows = profile ? sportSummaryRows(s.id, profile.sportProfile, t) : [];
                  return (
                    <article key={s.id} className={`sportcard sportcard-${s.id}`}>
                      <header className="sportcard-head">
                        <SportIcon iconKey={s.iconKey} size={22} />
                        <h3>{locale === 'en' ? s.nameEn : s.nameZh}</h3>
                      </header>
                      {profile ? (
                        <>
                          {profile.schemaValid === false ? <Banner tone="warn">{t('sport.schemaStale')}</Banner> : null}
                          <dl className="facts">
                            {rows.map((r) => (
                              <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>
                            ))}
                          </dl>
                        </>
                      ) : (
                        <p className="muted">{t('sport.profile.none')}</p>
                      )}
                      <Link href={`/family/members/${m.id}/sports/${s.id}`} className="btn o sm">
                        {profile ? t('sport.profile.edit') : t('sport.profile.fill')}
                      </Link>
                    </article>
                  );
                })}
              </div>
            </section>

            <Link href={`/family/members/${m.id}/coach-access`} className="menu-item panel-wide">
              <IconKey size={22} /><span>{t('grant.title')}</span><IconChevronRight size={20} />
            </Link>
          </>
        ) : null}
      </div>
    </div>
  );
}
