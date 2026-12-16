import Link from 'next/link';
import { IconPlus } from '@/components/icons';
import { ServerError } from '@/components/server-error';
import { EmptyState } from '@/components/ui';
import { requireSession } from '@/lib/guard';
import { loadCapabilities, loadHouseholds, loadSports } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { HouseholdForm } from '@/modules/profiles/components/household-form';
import { MemberCard } from '@/modules/profiles/components/member-card';
import { MEMBER_LIMIT } from '@/modules/profiles/lib/member-form';
import { moduleOn } from '@/modules/register';

export const generateMetadata = pageTitle('family.title');

export default async function FamilyPage() {
  const { t, locale } = await getI18n();
  const [households, caps, sports] = await Promise.all([loadHouseholds(), loadCapabilities(), loadSports()]);
  requireSession(households, '/family');
  if (!moduleOn(caps, 'profiles') || !moduleOn(caps, 'consent')) {
    return (
      <div className="wrap page-narrow">
        <EmptyState title={t('family.unavailable')} body={t('family.unavailable.hint')} />
      </div>
    );
  }
  if (!households.ok) {
    return (
      <div className="wrap">
        <ServerError error={households.error} />
      </div>
    );
  }
  const list = households.data;
  const names = new Map((sports.ok ? sports.data : []).map((s) => [s.id, locale === 'en' ? s.nameEn : s.nameZh]));
  const knownIds = list.map((h) => h.id);

  return (
    <div className="wrap page-end">
      <div className="crumb">
        <Link href="/me">{t('tab.me')}</Link> / {t('family.title')}
      </div>
      <header className="pagehead">
        <h1 className="h1">{t('family.title')}</h1>
      </header>

      {list.length === 0 ? (
        <div className="split">
          <EmptyState title={t('family.empty')} />
          <div className="sec">
            <h2 className="sectionhead">{t('family.createHousehold')}</h2>
            <HouseholdForm knownIds={knownIds} />
          </div>
        </div>
      ) : (
        <>
          {list.map((h) => (
            <section key={h.id} className="household sec" aria-labelledby={`h-${h.id}`}>
              <div className="household-head">
                <h2 id={`h-${h.id}`} className="household-name">
                  {h.name}
                </h2>
                {h.members.length < MEMBER_LIMIT ? (
                  <Link href={`/family/members/new?household=${h.id}`} className="btn sm">
                    <IconPlus size={18} />
                    {t('family.addMember')}
                  </Link>
                ) : (
                  <p className="row-meta">{t('family.limit')}</p>
                )}
              </div>
              {h.members.length === 0 ? (
                <p className="row-meta">{t('family.noMembers')}</p>
              ) : (
                <ul className="membergrid">
                  {h.members.map((m) => (
                    <MemberCard key={m.id} member={m} t={t} sportName={m.sport ? names.get(m.sport) : undefined} />
                  ))}
                </ul>
              )}
            </section>
          ))}
          <details className="another">
            <summary>{t('family.another')}</summary>
            <HouseholdForm knownIds={knownIds} />
          </details>
        </>
      )}
    </div>
  );
}
