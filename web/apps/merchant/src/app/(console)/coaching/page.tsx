import { LoadFailed, openModulePage } from '@/components/page-gate';
import { readJson, readResult, todayLocal } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { pick } from '@/lib/labels';
import { addDays } from '@/lib/shanghai';
import { CoachingView, type LessonRow } from '@/modules/coaching/components/coaching-view';
import type { Coach, CoachSchedule } from '@/modules/coaching/lib/types';
import { CoachGrants } from '@/modules/profiles/components/coach-grants';
import { readLocations } from '@/modules/scheduling/lib/server';
import type { StaffRow } from '@/modules/tenancy/lib/types';

export const dynamic = 'force-dynamic';

export default async function CoachingPage() {
  const page = await openModulePage('coaching');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const L = pick(locale);
  const today = todayLocal();
  const [coaches, schedule, staff, locs, caps] = await Promise.all([
    readResult<{ coaches: Coach[] }>(`/v1/coaching/tenants/${venue.tenantId}/coaches`, venue),
    readResult<CoachSchedule>(`/v1/coaching/schedule?from=${today}&to=${addDays(today, 13)}`, venue),
    readJson<{ staff: StaffRow[] }>(`/v1/tenants/${venue.tenantId}/staff`, venue),
    readLocations(venue),
    getCapabilities(),
  ]);
  if (!coaches.data || !schedule.data) return <LoadFailed locale={locale} status={coaches.data ? schedule.status : coaches.status} />;
  const lessons: LessonRow[] = schedule.data.coaches
    .flatMap((c) => c.bookings.map((b) => ({ ...b, coachProfileId: c.coachProfileId })))
    .sort((a, b) => (a.startAt ?? '').localeCompare(b.startAt ?? ''));

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{L('教练', 'Coaching')}</h1>
          <p>{L('教练档案、每周排班和私教课。', 'Coach profiles, weekly hours and private lessons.')}</p>
        </div>
      </div>
      <CoachingView
        locale={locale}
        role={venue.role}
        today={today}
        coaches={coaches.data.coaches}
        lessons={lessons}
        candidates={(staff?.staff ?? []).filter((s) => s.role === 'coach' && s.status === 'active').map((s) => s.id)}
        sports={caps.ok ? caps.capabilities.sports.filter((s) => s.open).map((s) => s.id) : ['badminton']}
        locations={(locs.data?.locations ?? []).map((l) => ({ id: l.id, name: l.name }))}
      />
      <CoachGrants locale={locale} tenantId={venue.tenantId} lockerOn={caps.ok && caps.capabilities.modules.some((m) => m.id === 'gear-locker')} />
    </>
  );
}
