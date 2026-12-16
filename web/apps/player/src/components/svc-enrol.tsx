'use client';

import './svc.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useI18n } from './i18n-provider';
import { Button, Dialog, FormError, useToasts } from './ui';
import { ClassCode } from './p4-class-code';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { formatDateTime } from '@/lib/time';
import type { ClassSession } from '@/lib/svc-types';

export type EnrolViewer = { signedIn: boolean; members: Array<{ id: string; name: string }>; activeMemberId: string | null };

type Props = {
  name: string;
  templateId: string;
  sessions: ClassSession[];
  viewer: EnrolViewer;
  path: string;
  /** `sessionId:memberId` pairs the backend confirmed as enrolled when the page was read. */
  enrolled: string[];
};

export function SvcSessions({ name, templateId, sessions, viewer, path, enrolled }: Props) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toasts = useToasts();
  const [target, setTarget] = useState<ClassSession | null>(null);
  const [memberId, setMemberId] = useState(viewer.activeMemberId ?? '');
  const [term, setTerm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const key = useRef(createActionKey());
  const mineKeys = new Set([...enrolled, ...done]);
  const [viewing, setViewing] = useState(viewer.activeMemberId ?? '');

  function open(session: ClassSession) {
    key.current.renew();
    setError(null);
    setTerm(false);
    setMemberId(viewing);
    setTarget(session);
  }

  async function enrol() {
    if (!target || !memberId || busy) return;
    setBusy(true);
    setError(null);
    const opts = { idempotencyKey: key.current.get() };
    const r = term
      ? await apiRequest<{ enrollments: Array<{ sessionId: string }> }>('POST', `classes/templates/${templateId}/term-enrollments`, { memberId, anchorSessionId: target.id }, opts)
      : await apiRequest('POST', `classes/sessions/${target.id}/enrollments`, { memberId, mode: 'single_session' }, opts);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    const ids = term ? (r.data as { enrollments: Array<{ sessionId: string }> }).enrollments.map((e) => e.sessionId) : [target.id];
    setDone((list) => [...list, ...ids.map((id) => `${id}:${memberId}`)]);
    setViewing(memberId);
    setTarget(null);
    toasts.push(term ? t('p4.class.termDone', { n: ids.length }) : t('svc.class.enrolDone'));
    router.refresh();
  }

  return (
    <>
      {viewer.members.length > 1 ? (
        <div className="svc-form">
          <label>
            {t('svc.class.member')}
            <select value={viewing} onChange={(e) => setViewing(e.target.value)}>
              {viewer.members.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
      {sessions.map((s) => {
        const left = Math.max(0, s.capacity - s.enrolledCount);
        const mine = mineKeys.has(`${s.id}:${viewing}`);
        return (
          <div key={s.id} className="svc-row">
            <div>
              <b>{formatDateTime(s.startsAt, locale)}</b>
              <span>{left > 0 ? t('svc.class.left', { n: left }) : t('svc.class.full')}</span>
            </div>
            {!viewer.signedIn ? (
              <Link href={`/login?next=${encodeURIComponent(path)}`} className="btn sm o">{t('svc.class.loginToEnrol')}</Link>
            ) : mine ? (
              <span className="svc-acts">
                <span className="tag g">{t('svc.class.enrolled')}</span>
                <ClassCode sessionId={s.id} memberId={viewing} />
              </span>
            ) : (
              <button type="button" className="btn sm" disabled={left === 0 || s.status !== 'scheduled'} onClick={() => open(s)}>
                {t('svc.class.enrol')}
              </button>
            )}
          </div>
        );
      })}
      <Dialog
        open={target !== null}
        title={t('svc.class.enrolTitle')}
        onClose={() => setTarget(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTarget(null)} disabled={busy}>{t('common.cancel')}</Button>
            <Button onClick={() => void enrol()} busy={busy} disabled={!memberId}>{t('common.confirm')}</Button>
          </>
        }
      >
        {target ? <p>{t('svc.class.enrolBody', { name, when: formatDateTime(target.startsAt, locale) })}</p> : null}
        {viewer.members.length > 0 ? (
          <div className="svc-form">
            <label>
              {t('svc.class.member')}
              <select value={memberId} onChange={(e) => { setMemberId(e.target.value); key.current.renew(); setError(null); }}>
                {viewer.members.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </label>
            <label>
              {t('p4.class.scope')}
              <select value={term ? 'term' : 'one'} onChange={(e) => { setTerm(e.target.value === 'term'); key.current.renew(); setError(null); }}>
                <option value="one">{t('p4.class.one')}</option>
                <option value="term">{t('p4.class.term')}</option>
              </select>
            </label>
          </div>
        ) : (
          <p>
            {t('svc.class.noMember')} <Link href="/family">{t('switcher.manage')}</Link>
          </p>
        )}
        <FormError error={error} />
      </Dialog>
      {toasts.node}
    </>
  );
}
