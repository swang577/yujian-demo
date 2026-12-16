'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { hhmm, shanghaiToUtcIso, todayShanghai } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { classesApi } from '../lib/api';

export type SessionChange = { kind: 'cancel' | 'move'; id: string; title: string; startsAt: string; endsAt: string };

/** Cancel or move one session. Enrolled members are messaged by the platform. */
export function SessionChangeDialog({ locale, change, onClose, onDone, api = classesApi }: { locale: Locale; change: SessionChange | null; onClose: () => void; onDone: (text: string) => void; api?: typeof classesApi }) {
  return change ? <Body key={`${change.kind}${change.id}`} locale={locale} change={change} onClose={onClose} onDone={onDone} api={api} /> : null;
}

function Body({ locale, change, onClose, onDone, api }: { locale: Locale; change: SessionChange; onClose: () => void; onDone: (text: string) => void; api: typeof classesApi }) {
  const L = pick(locale);
  const [date, setDate] = useState(todayShanghai(new Date(change.startsAt)));
  const [time, setTime] = useState(hhmm(change.startsAt));
  const [minutes, setMinutes] = useState(String(Math.round((Date.parse(change.endsAt) - Date.parse(change.startsAt)) / 60_000)));
  const [reason, setReason] = useState('');
  const [openedAt] = useState(() => Date.now());
  const act = useAction();
  const move = change.kind === 'move';
  const length = Number(minutes);
  const startsAt = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time) ? shanghaiToUtcIso(date, time) : null;
  const valid = move ? startsAt !== null && Date.parse(startsAt) > openedAt && Number.isInteger(length) && length >= 15 && length <= 360 : reason.trim() !== '';

  async function confirm() {
    if (!valid) return;
    const res = move
      ? await act.run(`${change.id}|${startsAt}|${length}`, (key) => api.rescheduleSession(change.id, { startsAt: startsAt!, endsAt: new Date(Date.parse(startsAt!) + length * 60_000).toISOString() }, key))
      : await act.run(`${change.id}|${reason.trim()}`, (key) => api.cancelSession(change.id, reason.trim(), key));
    if (res) onDone(move ? L('课次已改期。', 'Session moved.') : L('课次已取消。', 'Session cancelled.'));
  }

  return (
    <ConfirmDialog locale={locale} open danger={!move} title={move ? L('这节课改期', 'Move this session') : L('取消这节课？', 'Cancel this session?')} confirmLabel={move ? L('确认改期', 'Move') : L('确认取消这节课', 'Cancel the session')} busy={act.busy} disabled={!valid} error={act.error} onConfirm={() => void confirm()} onClose={onClose}>
      <p>{change.title}</p>
      {move ? (
        <>
          <p className="notice notice-warn">{L('已报名学员会收到改期通知。已有人签到的课次不能改期。', 'Enrolled members are told. A session with check-ins cannot move.')}</p>
          <div className="field-row">
            <label className="field"><span>{L('新日期', 'New date')}</span><input type="date" min={todayShanghai()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <label className="field"><span>{L('开始时间', 'Start')}</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
            <label className="field"><span>{L('时长（分钟）', 'Minutes')}</span><input inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.trim())} /></label>
          </div>
        </>
      ) : (
        <>
          <p className="notice notice-warn">{L('名额全部释放，已报名学员会收到通知，不扣课时。不能撤销。', 'All seats are released, members are told and no session is deducted. This cannot be undone.')}</p>
          <label className="field"><span>{L('原因（会留存记录）', 'Reason (kept on record)')}</span><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
        </>
      )}
    </ConfirmDialog>
  );
}
