'use client';

import { useLoad } from '@/lib/use-load';
import { useState } from 'react';
import { Dialog } from '@/components/dialog';
import { ErrorNotice } from '@/components/error-notice';
import { ApiError } from '@/lib/bff-client';
import { common, type Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { useAction } from '@/lib/use-action';
import { classesApi } from '../lib/api';
import { LeaveList } from './leave-list';
import { MemberPackages } from './member-packages';

type RosterProps = {
  locale: Locale;
  role: string;
  session: { id: string; title: string } | null;
  onClose: () => void;
  onDone: () => void;
  api?: typeof classesApi;
};

export function RosterDialog(props: RosterProps) {
  return props.session ? <SessionRoster key={props.session.id} {...props} /> : null;
}

function SessionRoster({
  locale,
  role,
  session,
  onClose,
  onDone,
  api = classesApi,
}: RosterProps) {
  const L = pick(locale);
  const c = common(locale);
  const [target, setTarget] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const act = useAction();
  const [leaving, setLeaving] = useState<string | null>(null);
  const [leaveReason, setLeaveReason] = useState('');
  const leaveAct = useAction();
  const id = session?.id;
  const canOverride = role !== 'coach';
  const canAdjust = role === 'owner' || role === 'manager';

  const { data: roster, error: loadError, reload: load } = useLoad(id ?? null, () => api.roster(id!));

  async function checkIn(memberId: string) {
    setTarget(memberId);
    setReason('');
    const res = await act.run(`${id}|${memberId}`, (key) => api.checkIn(id!, memberId, key));
    if (res) {
      load();
      onDone();
    }
  }

  async function doOverride(memberId: string) {
    const res = await act.run(`${id}|${memberId}|${reason.trim()}`, (key) => api.override(id!, memberId, reason.trim(), key));
    if (res) {
      setTarget(null);
      setReason('');
      load();
      onDone();
    }
  }

  async function recordLeave(memberId: string) {
    const res = await leaveAct.run(`${id}|${memberId}|${leaveReason.trim()}`, (key) => api.leave(id!, memberId, leaveReason.trim(), key));
    if (res) {
      setLeaving(null);
      setLeaveReason('');
      load();
      onDone();
    }
  }

  const outside = act.error instanceof ApiError && act.error.code === 'CHECKIN_OUTSIDE_WINDOW';

  return (
    <Dialog open={session !== null} size="lg" title={session?.title ?? ''} closeLabel={c.close} onClose={onClose}>
      {loadError ? (
        <ErrorNotice error={loadError} locale={locale} onRetry={load} />
      ) : !roster ? (
        <p className="help-text">{c.loading}…</p>
      ) : roster.members.length === 0 && !roster.leaves?.length ? (
        <div className="empty">
          <b>{L('还没有学员报名', 'No one enrolled yet')}</b>
          {L('学员（或监护人）在用户端报名后会出现在这里。', 'Members (or their guardians) enrol in the player app.')}
        </div>
      ) : (
        <>
          <p className="help-text">{L(`已报名 ${roster.enrolledCount} / ${roster.capacity}`, `${roster.enrolledCount} of ${roster.capacity} enrolled`)}</p>
          <ul className="lines">
            {roster.members.map((m) => (
              <li key={m.memberId} className="pkg">
                <span><b>{m.name}</b></span>
                <span className="actions">
                  <button type="button" className="btn btn-sm" aria-expanded={open === m.memberId} onClick={() => setOpen(open === m.memberId ? null : m.memberId)}>{L('课包', 'Packages')}</button>
                  {!m.checkedInAt && role !== 'coach' ? (
                    <button type="button" className="btn btn-sm" aria-expanded={leaving === m.memberId} aria-label={`${L('请假', 'Leave')} ${m.name}`} onClick={() => { leaveAct.clear(); setLeaving(leaving === m.memberId ? null : m.memberId); }}>{L('请假', 'Leave')}</button>
                  ) : null}
                  {m.checkedInAt ? (
                    <span className="chip chip-ok">{L('已签到', 'Checked in')}</span>
                  ) : (
                    <button type="button" className="btn btn-sm btn-primary" disabled={act.busy} aria-label={`${L('签到', 'Check in')} ${m.name}`} onClick={() => void checkIn(m.memberId)}>{L('签到', 'Check in')}</button>
                  )}
                </span>
                {outside && canOverride && target === m.memberId && !m.checkedInAt ? (
                  <div className="pkg-edit">
                    <label className="field">
                      <span>{L('补签原因（会留存记录）', 'Reason (kept on record)')}</span>
                      <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
                    </label>
                    <button type="button" className="btn btn-sm btn-primary" disabled={!reason.trim()} onClick={() => void doOverride(m.memberId)}>{L('确认补签', 'Confirm override')}</button>
                  </div>
                ) : null}
                {leaving === m.memberId ? (
                  <div className="pkg-edit">
                    <label className="field"><span>{L('请假原因', 'Reason for leave')}</span><input value={leaveReason} maxLength={200} onChange={(e) => setLeaveReason(e.target.value)} /></label>
                    <p className="help-text">{L('名额释放，本节不扣课时，之后可安排一次补课。', 'The seat is freed, nothing is deducted, and one make-up can be arranged.')}</p>
                    <button type="button" className="btn btn-sm btn-primary" disabled={!leaveReason.trim() || leaveAct.busy} onClick={() => void recordLeave(m.memberId)}>{L('确认请假', 'Record leave')}</button>
                    {leaveAct.error ? <ErrorNotice error={leaveAct.error} locale={locale} /> : null}
                  </div>
                ) : null}
                {open === m.memberId ? <div className="pkg-edit"><MemberPackages locale={locale} memberId={m.memberId} canAdjust={canAdjust} api={api} /></div> : null}
              </li>
            ))}
          </ul>
          <LeaveList locale={locale} sessionId={id!} leaves={roster.leaves ?? []} api={api} onDone={() => { load(); onDone(); }} />
        </>
      )}
      {act.error ? <ErrorNotice error={act.error} locale={locale} /> : null}
    </Dialog>
  );
}
