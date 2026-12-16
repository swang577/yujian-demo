'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorNotice } from '@/components/error-notice';
import { ApiError } from '@/lib/bff-client';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatFen } from '@/lib/money';
import { formatInstant, hhmm } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { CancelDialog } from '@/modules/bookings/components/cancel-dialog';
import { RescheduleDialog } from '@/modules/bookings/components/reschedule-dialog';
import { frontDeskApi, type Booking, type BookingType } from '../lib/api';
import { UUID } from './approval';

type Api = Pick<typeof frontDeskApi, 'booking' | 'checkInBooking' | 'overrideBooking' | 'cancelBooking' | 'cancellationQuote'> & Partial<Pick<typeof frontDeskApi, 'waive'>>;
const STATUS: Record<string, [string, string]> = {
  held: ['待付款', 'Awaiting payment'],
  pending_payment: ['待付款', 'Awaiting payment'],
  confirmed: ['已确认', 'Confirmed'],
  checked_in: ['已签到', 'Checked in'],
  completed: ['已完成', 'Completed'],
  cancelled: ['已取消', 'Cancelled'],
};

/** Work on one booking by its id (from the customer's order), since the day sheet carries none. */
export function BookingTools({ locale, lessonsOn, role, api = frontDeskApi, initialId, initialType }: { locale: Locale; lessonsOn: boolean; role: string; api?: Api; initialId?: string; initialType?: BookingType }) {
  const L = pick(locale);
  const router = useRouter();
  const [openedAt] = useState(() => Date.now());
  const [type, setType] = useState<BookingType>(initialType ?? 'court_booking');
  const [id, setId] = useState(initialId ?? '');
  const [booking, setBooking] = useState<Booking | null>(null);
  const [ask, setAsk] = useState<'cancel' | 'override' | 'move' | 'waive' | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const find = useAction();
  const act = useAction();
  const valid = UUID.test(id);
  // mirrors the backend: desk staff check in and cancel; a coach may only cancel a court booking
  const canCheckIn = ['owner', 'manager', 'front_desk'].includes(role);
  const canCancel = canCheckIn || (role === 'coach' && type === 'court_booking');
  const outside = act.error instanceof ApiError && act.error.code === 'CHECKIN_OUTSIDE_WINDOW';

  async function load() {
    const res = await find.run(`${type}|${id}`, () => api.booking(type, id));
    setBooking(res?.value ?? null);
  }
  // opened from a booking alert
  const opened = useRef(false);
  useEffect(() => {
    if (initialId && !opened.current) {
      opened.current = true;
      void load();
    }
  });
  async function done(text: string) {
    setAsk(null);
    setReason('');
    setNote(text);
    await load();
    router.refresh();
  }
  async function checkIn() {
    if (await act.run(`in|${id}`, (key) => api.checkInBooking(type, id, key))) await done(L('已签到', 'Checked in'));
  }
  async function confirm() {
    if (ask === 'override' && (await act.run(`over|${id}|${reason.trim()}`, (key) => api.overrideBooking(type, id, reason.trim(), key)))) await done(L('已补签', 'Checked in with reason'));
  }
  async function waive() {
    if (await act.run(`waive|${id}|${reason.trim()}`, (key) => (api.waive ?? frontDeskApi.waive)(type, id, reason.trim(), key))) await done(L('已免除扣款并退回', 'Forfeit waived and returned'));
  }
  // a late cancel or a no-show kept money, sessions or balance that staff may give back
  const waivable = canCheckIn && booking !== null && !booking.waivedAt && (Boolean(booking.forfeitedAt) || (booking.status === 'confirmed' && booking.endAt !== null && Date.parse(booking.endAt) < openedAt));
  const reset = () => {
    setBooking(null);
    setNote('');
    find.clear();
    act.clear();
  };

  return (
    <section className="panel">
      <h2>{L('按订单办理', 'Work on one booking')}</h2>
      <p className="sub">{L('输入客户订单里的预订编号，可查看、签到、补签或取消。', "Enter the booking id from the customer's order to view, check in or cancel it.")}</p>
      <form onSubmit={(e) => { e.preventDefault(); if (valid) void load(); }}>
        <div className="field-row">
          <label className="field">
            <span>{L('类型', 'Type')}</span>
            <select value={type} onChange={(e) => { setType(e.target.value as BookingType); reset(); }}>
              <option value="court_booking">{L('场地订场', 'Court booking')}</option>
              {lessonsOn ? <option value="lesson_booking">{L('私教课', 'Private lesson')}</option> : null}
            </select>
          </label>
          <label className="field"><span>{L('预订编号', 'Booking id')}</span><input autoComplete="off" value={id} maxLength={36} onChange={(e) => { setId(e.target.value.trim()); reset(); }} /></label>
        </div>
        <button type="submit" className="btn" disabled={!valid || find.busy}>{L('查询', 'Look up')}</button>
      </form>
      {find.error ? <ErrorNotice error={find.error} locale={locale} /> : null}
      <div aria-live="polite">{note ? <p className="notice notice-ok">{note}</p> : null}</div>
      {booking ? (
        <div style={{ marginTop: 12 }}>
          <dl className="kv">
            <dt>{L('时间', 'Time')}</dt><dd className="num">{booking.startAt ? formatInstant(booking.startAt, locale) : '—'}{booking.endAt ? `–${hhmm(booking.endAt)}` : ''}</dd>
            <dt>{L('状态', 'Status')}</dt><dd>{STATUS[booking.status] ? L(...STATUS[booking.status]!) : booking.status}</dd>
            {booking.totalFen !== undefined ? <><dt>{L('金额', 'Amount')}</dt><dd className="num">{formatFen(booking.totalFen)}</dd></> : null}
          </dl>
          {booking.status === 'confirmed' && (canCheckIn || canCancel) ? (
            <div className="actions" style={{ marginTop: 10 }}>
              {canCheckIn ? <button type="button" className="btn btn-primary" disabled={act.busy} onClick={() => void checkIn()}>{L('签到', 'Check in')}</button> : null}
              {outside ? <button type="button" className="btn" onClick={() => setAsk('override')}>{L('填原因补签', 'Check in with reason')}</button> : null}
              {canCheckIn ? <button type="button" className="btn" onClick={() => setAsk('move')}>{L('改期', 'Reschedule')}</button> : null}
              {canCancel ? <button type="button" className="btn" onClick={() => { act.clear(); setAsk('cancel'); }}>{L('取消预订', 'Cancel booking')}</button> : null}
            </div>
          ) : null}
          {waivable ? <div className="actions" style={{ marginTop: 10 }}><button type="button" className="btn" onClick={() => { act.clear(); setAsk('waive'); }}>{L('免除扣款', 'Waive the forfeit')}</button></div> : null}
          {act.error && !ask ? <ErrorNotice error={act.error} locale={locale} /> : null}
        </div>
      ) : null}
      <ConfirmDialog
        locale={locale}
        open={ask === 'override'}
        title={L('超出时间补签', 'Check in outside the window')}
        confirmLabel={L('确认补签', 'Check in')}
        busy={act.busy}
        disabled={!reason.trim()}
        error={outside ? null : act.error}
        onConfirm={() => void confirm()}
        onClose={() => { setAsk(null); act.clear(); }}
      >
        <label className="field"><span>{L('补签原因（会留存记录）', 'Reason (kept on record)')}</span><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
      </ConfirmDialog>
      <ConfirmDialog locale={locale} open={ask === 'waive'} title={L('免除这笔扣款？', 'Waive this forfeit?')} confirmLabel={L('确认免除并退回', 'Waive and return')} busy={act.busy} disabled={!reason.trim()} error={act.error} onConfirm={() => void waive()} onClose={() => { setAsk(null); act.clear(); }}>
        <p>{L('钱款、课时或储值会全额退回给客户，爽约记录同时撤销。', 'The money, sessions or balance go back to the customer and any strike is removed.')}</p>
        <label className="field"><span>{L('原因（会留存记录）', 'Reason (kept on record)')}</span><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
      </ConfirmDialog>
      <RescheduleDialog
        locale={locale}
        target={ask === 'move' && booking ? { type, id, label: booking.startAt ? formatInstant(booking.startAt, locale) : '', slotCount: booking.slotIds?.length ?? 1, payMethod: booking.payMethod, totalFen: booking.totalFen, locationId: booking.locationId, coachProfileId: booking.coachProfileId } : null}
        onClose={() => setAsk(null)}
        onDone={() => void done(L('已改期', 'Rescheduled'))}
      />
      <CancelDialog
        locale={locale}
        target={ask === 'cancel' ? { type, id, label: '' } : null}
        quote={api.cancellationQuote}
        cancel={api.cancelBooking}
        onClose={() => setAsk(null)}
        onDone={() => void done(L('已取消', 'Cancelled'))}
      />
    </section>
  );
}
