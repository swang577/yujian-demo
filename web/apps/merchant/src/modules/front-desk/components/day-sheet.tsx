'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { DaySheetRow } from '@/lib/backend';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { hhmm } from '@/lib/shanghai';
import { RosterDialog } from '@/modules/classes/components/roster-dialog';
import { LessonCheckIn, type CheckInTarget } from '@/modules/coaching/components/lesson-check-in';
import type { Coach } from '@/modules/coaching/lib/types';
import { frontDeskApi } from '../lib/api';
import { rowKind } from '../lib/rows';
import { LessonWalkIn } from './lesson-walk-in';
import { QrCheckIn } from './qr-check-in';

/** Desk check-in of a court booking: the same dialog as a lesson, against the court endpoints. */
const courtCheckIn = {
  checkIn: (id: string, key: string) => frontDeskApi.checkInBooking('court_booking', id, key) as Promise<{ status: string }>,
  override: (id: string, reason: string, key: string) => frontDeskApi.overrideBooking('court_booking', id, reason, key) as Promise<{ status: string }>,
};
// mirrors the backend: a coach does not check courts in
const COURT_ROLES = ['owner', 'manager', 'front_desk'];

export function DaySheet({
  locale,
  rows,
  coaches,
  role,
  today,
  sheetDate = today,
  lessonsOn,
  classesOn,
}: {
  locale: Locale;
  rows: DaySheetRow[];
  coaches: Coach[];
  role: string;
  today: string;
  sheetDate?: string;
  lessonsOn: boolean;
  classesOn: boolean;
}) {
  const L = pick(locale);
  const router = useRouter();
  const [lesson, setLesson] = useState<CheckInTarget | null>(null);
  const [court, setCourt] = useState<CheckInTarget | null>(null);
  const [session, setSession] = useState<{ id: string; title: string } | null>(null);
  const [qr, setQr] = useState(false);
  const [walkIn, setWalkIn] = useState(false);
  const done = () => router.refresh();

  return (
    <>
      <div className="actions toolbar">
        <button type="button" className="btn" onClick={() => setQr(true)}>{L('扫码签到', 'Scan QR')}</button>
        {lessonsOn ? <button type="button" className="btn" onClick={() => setWalkIn(true)}>{L('到店约课', 'Walk-in lesson')}</button> : null}
      </div>
      <div className="sheet table-scroll">
        {rows.length === 0 ? (
          <div className="empty">
            <b>{L('这一天还没有预订', 'Nothing booked yet')}</b>
            {L('前台或平台上的订场都会出现在这里。', 'Walk-in bookings made at the desk will show up here.')}
            <div><a className="btn btn-primary" href="/court-booking">{L('去订场', 'Book a court')}</a></div>
          </div>
        ) : (
          <table className="stack">
            <thead>
              <tr>
                <th>{L('时间', 'Time')}</th>
                <th>{L('场地', 'Court')}</th>
                <th>{L('客户', 'Customer')}</th>
                <th>{L('来源', 'Source')}</th>
                <th>{L('状态', 'Status')}</th>
                <th>{L('签到', 'Check-in')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const kind = rowKind(r);
                const checked = r.checkInStatus === 'checked_in';
                const time = `${hhmm(r.startAt)}–${hhmm(r.endAt)}`;
                const bookingId = kind === 'class' ? null : r.bookingId;
                const mayCheckIn = kind === 'lesson' ? lessonsOn : COURT_ROLES.includes(role);
                const target = bookingId ? { bookingId, label: `${r.customerLabel} · ${r.resource} · ${time}` } : null;
                return (
                  <tr key={r.id}>
                    <td className="time num" data-label={L('时间', 'Time')}>{time}</td>
                    <td data-label={L('场地', 'Court')}>
                      {r.resource}
                      {kind !== 'court' ? <span className="chip chip-warn tag">{kind === 'class' ? L('班课', 'Class') : L('私教', 'Lesson')}</span> : null}
                    </td>
                    <td data-label={L('客户', 'Customer')}>{r.customerLabel}</td>
                    <td data-label={L('来源', 'Source')}><span className={`chip ${r.source === 'front_desk' ? 'chip-ok' : 'chip-plat'}`}>{r.source === 'front_desk' ? L('前台', 'Desk') : L('平台', 'App')}</span></td>
                    <td data-label={L('状态', 'Status')}><span className={`chip ${checked ? 'chip-ok' : 'chip-mute'}`}>{checked ? L('已签到', 'Checked in') : L('待到场', 'Expected')}</span></td>
                    <td data-label={L('签到', 'Check-in')}>
                      {kind === 'class' && classesOn ? (
                        <button type="button" className="btn btn-sm" onClick={() => setSession({ id: r.id, title: `${r.customerLabel} · ${time}` })}>{L('名单与签到', 'Roster')}</button>
                      ) : target && (kind === 'court' || lessonsOn) ? (
                        <div className="actions">
                          {!checked && mayCheckIn ? (
                            <button type="button" className="btn btn-sm" aria-label={`${L('签到', 'Check in')} ${r.customerLabel} ${time}`} onClick={() => (kind === 'lesson' ? setLesson(target) : setCourt(target))}>{L('签到', 'Check in')}</button>
                          ) : null}
                          <a className="btn btn-sm" aria-label={`${L('办理', 'Open')} ${r.customerLabel} ${time}`} href={`/front-desk?type=${kind}_booking&booking=${target.bookingId}&date=${sheetDate}`}>{L('办理', 'Open')}</a>
                        </div>
                      ) : (
                        <small className="help">—</small>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <LessonCheckIn locale={locale} target={lesson} onClose={() => setLesson(null)} onDone={done} />
      <LessonCheckIn locale={locale} title={L('订场签到', 'Check in court booking')} api={courtCheckIn} target={court} onClose={() => setCourt(null)} onDone={done} />
      <RosterDialog locale={locale} role={role} session={session} onClose={() => setSession(null)} onDone={done} />
      <QrCheckIn locale={locale} open={qr} onClose={() => setQr(false)} onDone={done} />
      <LessonWalkIn locale={locale} open={walkIn} coaches={coaches} today={today} role={role} onClose={() => setWalkIn(false)} onDone={done} />
    </>
  );
}
