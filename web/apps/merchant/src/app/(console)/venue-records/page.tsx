import { isModuleEnabled } from '@aiyundong/module-sdk';
import { LoadFailed, openModulePage } from '@/components/page-gate';
import { getCapabilities } from '@/lib/capabilities';
import { pick } from '@/lib/labels';
import { MemberImport } from '@/modules/venue-records/components/member-import';
import { DailyDashboard, Exports } from '@/modules/venue-records/components/reports';
import { Students } from '@/modules/venue-records/components/students';

export const dynamic = 'force-dynamic';

export default async function VenueRecordsPage() {
  const page = await openModulePage('venue-records');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const L = pick(locale);
  const caps = await getCapabilities();
  const manager = venue.role === 'owner' || venue.role === 'manager';
  const desk = manager || venue.role === 'front_desk';

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{L('学员与数据', 'Students & data')}</h1>
          <p>{L('学员联系方式、每日数据、导出和老学员导入。', 'Student contacts, daily numbers, exports and member import.')}</p>
        </div>
      </div>
      {desk || venue.role === 'coach' ? <Students locale={locale} /> : <LoadFailed locale={locale} status={403} />}
      {manager ? <DailyDashboard locale={locale} /> : null}
      {desk ? <Exports locale={locale} /> : null}
      {manager && caps.ok && isModuleEnabled('member-import', caps.capabilities) ? <MemberImport locale={locale} /> : null}
    </>
  );
}
