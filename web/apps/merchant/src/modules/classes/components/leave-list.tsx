'use client';

import { useState } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import { LoadState } from '@/components/load-state';
import { pageTenantHeader } from '@/lib/bff-client';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { addDays, formatInstant, todayShanghai } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';
import type { classesApi } from '../lib/api';
import type { ClassSession, ClassTemplate, Leave } from '../lib/types';

/** Later sessions with a free seat in the same sport as the missed one (the backend refuses other sports). */
export function makeupChoices(missedId: string, sessions: ClassSession[], templates: ClassTemplate[], now = Date.now()): ClassSession[] {
  const sport = (templateId?: string) => templates.find((t) => t.id === templateId)?.sportId;
  const missed = sport(sessions.find((s) => s.id === missedId)?.templateId);
  return sessions.filter((s) => s.id !== missedId && s.status === 'scheduled' && Date.parse(s.startsAt) > now && s.enrolledCount < s.capacity && (!missed || sport(s.templateId) === missed));
}

/** Members on leave from this session, and the one make-up each may be given. */
export function LeaveList({ locale, sessionId, leaves, api, onDone }: { locale: Locale; sessionId: string; leaves: Leave[]; api: typeof classesApi; onDone: () => void }) {
  const L = pick(locale);
  if (leaves.length === 0) return null;
  return (
    <>
      <h3>{L('请假', 'On leave')}</h3>
      <ul className="lines">
        {leaves.map((l) => (
          <LeaveRow key={l.enrollmentId} sessionId={sessionId} locale={locale} leave={l} api={api} onDone={onDone} />
        ))}
      </ul>
    </>
  );
}

function LeaveRow({ locale, sessionId, leave, api, onDone }: { locale: Locale; sessionId: string; leave: Leave; api: typeof classesApi; onDone: () => void }) {
  const L = pick(locale);
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState('');
  const act = useAction();
  const upcoming = useLoad(open ? 'upcoming' : null, async () => {
    const tenantId = pageTenantHeader()['x-ayd-tenant'] ?? '';
    const today = todayShanghai();
    // the missed session may be past, so look back far enough to learn its sport
    const [s, t] = await Promise.all([api.sessions(tenantId, addDays(today, -30), addDays(today, 55)), api.templates(tenantId)]);
    return makeupChoices(sessionId, s.sessions, t.templates).map((x) => ({ id: x.id, label: `${formatInstant(x.startsAt, locale)} ${t.templates.find((y) => y.id === x.templateId)?.name ?? ''}` }));
  });

  async function arrange() {
    if (await act.run(`${leave.enrollmentId}|${session}`, (key) => api.makeup(leave.enrollmentId, session, key))) {
      setOpen(false);
      onDone();
    }
  }

  return (
    <li className="pkg">
      <span><b>{leave.name}</b> <small className="help">{leave.reason}</small></span>
      {leave.makeupSessionId ? (
        <span className="chip chip-ok">{L('已安排补课', 'Make-up arranged')}</span>
      ) : (
        <button type="button" className="btn btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>{L('安排补课', 'Arrange make-up')}</button>
      )}
      {open ? (
        <div className="pkg-edit">
          <LoadState locale={locale} loading={upcoming.loading} error={upcoming.error} onRetry={upcoming.reload} has={upcoming.data !== null} />
          {upcoming.data ? (
            <>
              <label className="field"><span>{L('补到哪一节（需同一运动项目）', 'Session (same sport)')}</span>
                <select value={session} onChange={(e) => setSession(e.target.value)}>
                  <option value="">{L('请选择', 'Choose')}</option>
                  {upcoming.data.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
              <button type="button" className="btn btn-sm btn-primary" disabled={!session || act.busy} onClick={() => void arrange()}>{L('确认补课', 'Confirm')}</button>
            </>
          ) : null}
          {act.error ? <ErrorNotice error={act.error} locale={locale} /> : null}
        </div>
      ) : null}
    </li>
  );
}
