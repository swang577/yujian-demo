import { isModuleEnabled } from '@aiyundong/module-sdk';
import { notFound } from 'next/navigation';
import { LoadFailed, openModulePage } from '@/components/page-gate';
import { readJson, readResult, todayLocal, type DaySheetRow } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { isRealDate } from '@/lib/shanghai';
import type { Coach } from '@/modules/coaching/lib/types';
import { ApprovalCard } from '@/modules/front-desk/components/approval';
import { BookingTools } from '@/modules/front-desk/components/booking-tools';
import { CustomerDesk } from '@/modules/front-desk/components/customer-desk';
import { DaySheet } from '@/modules/front-desk/components/day-sheet';
import { SharedCourts } from '@/modules/front-desk/components/shared-courts';

export default async function FrontDeskPage({ searchParams }: { searchParams: Promise<{ date?: string; booking?: string; type?: string }> }) {
  const page = await openModulePage('front-desk');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const caps = await getCapabilities();
  if (!caps.ok) notFound();
  const lessonsOn = isModuleEnabled('coaching', caps.capabilities);
  const en = locale === 'en';
  const { date: q, booking: openId, type: openType } = await searchParams;
  const today = todayLocal();
  const date = q && isRealDate(q) ? q : today;
  const [sheet, coaches] = await Promise.all([
    readResult<{ rows: DaySheetRow[] }>(`/v1/front-desk/day-sheet?date=${date}`, venue),
    lessonsOn ? readJson<{ coaches: Coach[] }>(`/v1/coaching/tenants/${venue.tenantId}/coaches`, venue) : null,
  ]);
  const data = sheet.data;
  const rows = (data?.rows ?? []).slice().sort((a, b) => a.startAt.localeCompare(b.startAt) || a.resource.localeCompare(b.resource, 'zh'));
  const frontCount = rows.filter((r) => r.source === 'front_desk').length;
  const checked = rows.filter((r) => r.checkInStatus === 'checked_in').length;
  const customers = new Set(rows.map((r) => r.customerLabel)).size;
  const step = (d: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(new Date(`${date}T12:00:00+08:00`).getTime() + d * 86_400_000));

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{en ? 'Front desk' : '前台'}</h1>
          <p>{en ? 'Everything booked for the day, in the order guests arrive.' : '当天所有预订，按到场顺序排列。'}</p>
        </div>
        <div className="actions">
          <a className="btn" href={`?date=${step(-1)}`} aria-label={en ? 'Previous day' : '前一天'}>‹</a>
          <b className="num" style={{ minWidth: 104, textAlign: 'center' }}>{date}{date === today ? (en ? ' · today' : ' · 今天') : ''}</b>
          <a className="btn" href={`?date=${step(1)}`} aria-label={en ? 'Next day' : '后一天'}>›</a>
          <a className="btn btn-primary" href="/court-booking">{en ? 'New booking' : '到店订场'}</a>
        </div>
      </div>

      <div className="stats">
        <div className="stat"><span>{en ? 'Booked hours' : '已订时段'}</span><b className="num">{rows.length}</b></div>
        <div className="stat"><span>{en ? 'Guests' : '客户'}</span><b className="num">{customers}</b></div>
        <div className="stat"><span>{en ? 'Checked in' : '已签到'}</span><b className="num">{checked}</b></div>
        <div className="stat"><span>{en ? 'Booked at the desk' : '前台订的'}</span><b className="num">{frontCount}</b></div>
      </div>

      {data === null ? (
        <LoadFailed locale={locale} status={sheet.status} />
      ) : (
        <>
          <DaySheet
            locale={locale}
            rows={rows}
            coaches={coaches?.coaches ?? []}
            role={venue.role}
            today={today}
            sheetDate={date}
            lessonsOn={lessonsOn}
            classesOn={isModuleEnabled('classes', caps.capabilities)}
          />
        </>
      )}
      <div style={{ marginTop: 16 }}>
        <BookingTools key={openId ?? 'blank'} initialId={openId && /^[0-9a-f-]{36}$/i.test(openId) ? openId : undefined} initialType={openType === 'lesson_booking' ? 'lesson_booking' : 'court_booking'} locale={locale} lessonsOn={lessonsOn} role={venue.role} />
        <CustomerDesk locale={locale} role={venue.role} tenantId={venue.tenantId} cardOn={isModuleEnabled('member-card', caps.capabilities)} salesOn={isModuleEnabled('packages', caps.capabilities)} />
        {isModuleEnabled('court-booking', caps.capabilities) && venue.role !== 'coach' ? <SharedCourts locale={locale} locationId={venue.locationId} /> : null}
        {venue.role === 'owner' || venue.role === 'manager' ? <ApprovalCard locale={locale} /> : null}
      </div>
    </>
  );
}
