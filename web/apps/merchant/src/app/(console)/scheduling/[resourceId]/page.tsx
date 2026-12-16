import { EMPTY_CAPABILITIES, isModuleEnabled } from '@aiyundong/module-sdk';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NoVenue } from '@/components/no-venue';
import { loadVenue, todayLocal } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { common, fmt } from '@/lib/i18n';
import { readLocale } from '@/lib/locale';
import { CourtEditor } from '@/modules/scheduling/components/court-editor';
import { inferWeeklyHours } from '@/modules/scheduling/lib/infer-hours';
import { readCourts, readLocations, readSchedule } from '@/modules/scheduling/lib/server';
import { st } from '@/modules/scheduling/messages';
import { UUID_RE } from '@/lib/tenant';

export const dynamic = 'force-dynamic';

export default async function CourtPage({ params }: { params: Promise<{ resourceId: string }> }) {
  const caps = await getCapabilities();
  if (!caps.ok || !isModuleEnabled('scheduling', caps.ok ? caps.capabilities : EMPTY_CAPABILITIES)) notFound();
  const { resourceId } = await params;
  if (!UUID_RE.test(resourceId)) notFound();
  const locale = await readLocale();
  const loaded = await loadVenue();
  if (!loaded.ok) return <NoVenue locale={locale} reason={loaded.reason} />;
  const { venue } = loaded;
  const t = st(locale);
  const c = common(locale);
  const today = todayLocal();

  // No GET for one resource exists: find it among the courts of the tenant's locations.
  const locs = await readLocations(venue);
  const lists = await Promise.all((locs.data?.locations ?? []).map((l) => readCourts(venue, l.id)));
  const resource = lists.flatMap((l) => l.data?.resources ?? []).find((r) => r.id === resourceId.toLowerCase());
  if (!resource) {
    return (
      <>
        <div className="sheet"><div className="empty"><b>{t.notFoundTitle}</b>{t.notFoundDesc}<div><Link className="btn" href="/scheduling">{t.back}</Link></div></div></div>
      </>
    );
  }
  const schedule = await readSchedule(venue, resource.id, today);
  if (schedule.status === 403) {
    return <div className="sheet"><div className="empty"><b>{c.noAccessTitle}</b>{c.noAccess}</div></div>;
  }
  if (!schedule.data) {
    return <div className="sheet"><div className="empty"><b>{t.loadFail}</b><a className="btn" href="">{c.retry}</a></div></div>;
  }
  const slots = schedule.data.resource.slots;
  const canEdit = venue.role === 'owner' || venue.role === 'manager';
  const canBlock = canEdit || venue.role === 'front_desk';
  const location = locs.data?.locations.find((l) => l.id === resource.locationId);

  return (
    <>
      <div className="pagehead">
        <div>
          <p style={{ margin: '0 0 4px' }}><Link className="link-btn" href={`/scheduling${location && !location.isPrimary ? `?loc=${location.id}` : ''}`}>← {t.back}</Link></p>
          <h1>{resource.name}</h1>
          <p>
            {fmt(t.courtMeta, { n: resource.slotMinutes })} · {location?.name ?? ''}{' '}
            {slots.length > 0 ? <span className="chip chip-ok">{t.active}</span> : <span className="chip chip-warn">{t.noHours}</span>}
          </p>
        </div>
      </div>
      <CourtEditor
        locale={locale}
        resource={{ id: resource.id, name: resource.name, slotMinutes: resource.slotMinutes, status: resource.status }}
        today={today}
        slots={slots}
        initial={inferWeeklyHours(slots, today)}
        canEditHours={canEdit}
        canBlock={canBlock}
      />
    </>
  );
}
