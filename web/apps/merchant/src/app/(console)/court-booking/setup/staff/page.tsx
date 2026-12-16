import { NoVenue } from '@/components/no-venue';
import { loadVenue, readResult } from '@/lib/backend';
import { common } from '@/lib/i18n';
import { readLocale } from '@/lib/locale';
import { SetupTabs } from '@/modules/court-booking/components/setup-tabs';
import { cbt } from '@/modules/court-booking/messages';
import { StaffView } from '@/modules/tenancy/components/staff-view';
import { canWriteStaff } from '@/modules/tenancy/lib/staff';
import type { StaffRow } from '@/modules/tenancy/lib/types';
import { tt } from '@/modules/tenancy/messages';

export const dynamic = 'force-dynamic';

export default async function StaffPage() {
  const locale = await readLocale();
  const loaded = await loadVenue();
  if (!loaded.ok) return <NoVenue locale={locale} reason={loaded.reason} />;
  const { venue } = loaded;
  const t = tt(locale);
  const [list, me] = await Promise.all([
    readResult<{ staff: StaffRow[] }>(`/v1/tenants/${venue.tenantId}/staff`, venue),
    readResult<StaffRow>(`/v1/tenants/${venue.tenantId}/staff/me`, venue),
  ]);
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{cbt(locale).setupTitle}</h1>
          <p>{venue.tenantName}</p>
        </div>
      </div>
      <SetupTabs locale={locale} active="/court-booking/setup/staff" />
      {list.status === 403 ? (
        <div className="sheet"><div className="empty"><b>{t.noAccessTitle}</b>{common(locale).noAccess}</div></div>
      ) : !list.data ? (
        <div className="sheet"><div className="empty"><b>{t.loadFail}</b><a className="btn" href="">{common(locale).retry}</a></div></div>
      ) : (
        <StaffView
          locale={locale}
          tenantId={venue.tenantId}
          myRole={venue.role}
          meId={me.data?.id ?? null}
          rows={list.data.staff}
          canWrite={canWriteStaff(venue.role)}
          origin=""
        />
      )}
    </>
  );
}
