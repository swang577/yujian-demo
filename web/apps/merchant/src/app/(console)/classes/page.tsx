import { LoadFailed, openModulePage } from '@/components/page-gate';
import { readJson, readResult, todayLocal } from '@/lib/backend';
import { pick } from '@/lib/labels';
import { addDays } from '@/lib/shanghai';
import { ClassesView } from '@/modules/classes/components/classes-view';
import type { ClassSession, ClassTemplate } from '@/modules/classes/lib/types';
import type { Coach } from '@/modules/coaching/lib/types';
import { readLocations } from '@/modules/scheduling/lib/server';

export const dynamic = 'force-dynamic';

export default async function ClassesPage() {
  const page = await openModulePage('classes');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const L = pick(locale);
  const today = todayLocal();
  const [templates, sessions, coaches, locs] = await Promise.all([
    readResult<{ templates: ClassTemplate[] }>(`/v1/classes/tenants/${venue.tenantId}/templates`, venue),
    readResult<{ sessions: ClassSession[] }>(`/v1/classes/sessions?tenantId=${venue.tenantId}&from=${today}&to=${addDays(today, 27)}`, venue),
    readJson<{ coaches: Coach[] }>(`/v1/coaching/tenants/${venue.tenantId}/coaches`, venue),
    readLocations(venue),
  ]);
  if (!templates.data || !sessions.data) return <LoadFailed locale={locale} status={templates.data ? sessions.status : templates.status} />;

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{L('班课', 'Classes')}</h1>
          <p>{L('开班、看报名名单、给学员签到。', 'Run group classes, see rosters and check members in.')}</p>
        </div>
      </div>
      <ClassesView
        locale={locale}
        role={venue.role}
        today={today}
        templates={templates.data.templates}
        sessions={sessions.data.sessions.filter((s) => s.status === 'scheduled')}
        coaches={coaches?.coaches ?? []}
        locations={(locs.data?.locations ?? []).map((l) => ({ id: l.id, name: l.name }))}
      />
    </>
  );
}
