import { requestTime } from '@/lib/request-time';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { scheduleLabel, sportName, weaponLabel } from '@/components/svc-cards';
import { ServerError } from '@/components/server-error';
import { loadEnrolled } from '@/lib/enrolments';
import { SvcSessions } from '@/components/svc-enrol';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { loadClassSessions, loadCoaches, loadTemplates, loadViewer } from '@/lib/svc-data';
import { addDays, coachName, sportColor } from '@/lib/svc-types';
import { SportAvatar } from '@/components/sport-avatar';
import { todayShanghai } from '@/lib/time';
import { isUuid } from '@/lib/uuid';

export const generateMetadata = pageTitle('svc.classes');

export default async function ClassPage({ params }: { params: Promise<{ templateId: string }> }) {
  const { templateId } = await params;
  if (!isUuid(templateId)) notFound();
  const { t } = await getI18n();
  const path = `/services/classes/${templateId}`;
  const viewer = await loadViewer(path);
  const today = todayShanghai();
  const [templates, sessions, coaches] = await Promise.all([loadTemplates(), loadClassSessions(today, addDays(today, 28)), loadCoaches()]);
  const item = templates.items.find((c) => c.id === templateId);
  if (!item) {
    if (templates.error && !templates.error.ok) return <div className="wrap"><ServerError error={templates.error.error} /></div>;
    notFound();
  }
  const coach = coaches.items.find((c) => c.id === item.coachProfileId);
  const upcoming = sessions.items.filter((s) => s.templateId === item.id && Date.parse(s.startsAt) > requestTime());

  const probe = viewer.signedIn ? await loadEnrolled(upcoming, viewer.members.map((m) => m.id)) : { enrolled: [], incomplete: false };

  return (
    <div className="wrap page-end">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href={`/services?sport=${item.sportId}`}>{t('svc.title')}</Link> / {t('svc.classes')}
      </div>
      <div className="dhd" style={{ backgroundColor: sportColor(item.sportId) }}>
        <SportAvatar name={item.name} sport={item.sportId} />
        <div>
          <h2 role="heading" aria-level={1}>{item.name}</h2>
          <p>
            {[sportName(t, item.sportId), weaponLabel(t, [item.weapon]), item.levelLabel, scheduleLabel(t, item), item.durationMinutes ? t('svc.class.duration', { n: item.durationMinutes }) : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <span className="pill">{t('svc.class.capacity', { n: item.capacity })}</span>
        </div>
      </div>
      <div className="res">
        <div>
          {item.description ? (
            <section className="sec">
              <h2>{t('svc.coach.intro')}</h2>
              <p className="comm-pre">{item.description}</p>
            </section>
          ) : null}
          <section className="sec">
            <h2>{t('svc.class.sessions')}</h2>
            {sessions.error && !sessions.error.ok ? <ServerError error={sessions.error.error} /> : null}
            {probe.incomplete ? <p className="svc-note" role="status">{t('p4.my.unchecked')}</p> : null}
            {upcoming.length > 0 ? <SvcSessions name={item.name} templateId={item.id} sessions={upcoming} viewer={viewer} path={path} enrolled={probe.enrolled} /> : <p className="meta">{t('svc.class.sessions.empty')}</p>}
            <p className="svc-note">{`${t('svc.class.cancelNote')} ${t('p4.class.noCancel')}`}</p>
          </section>
        </div>
        {coach ? (
          <aside className="sec stick">
            <h2>{t('svc.coaches')}</h2>
            <Link href={`/services/coaches/${coach.id}`} className="lk3">{coachName(coach)}</Link>
            <p className="meta">{coach.credential}</p>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
