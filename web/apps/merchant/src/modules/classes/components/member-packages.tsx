'use client';

import { useLoad } from '@/lib/use-load';
import { useState } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import { common, type Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatDateLabel, todayShanghai } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { classesApi } from '../lib/api';
import type { MemberPackage } from '../lib/types';

/** One member's packages; owner and manager can correct a balance after a review step. */
export function MemberPackages({
  locale,
  memberId,
  canAdjust,
  api = classesApi,
}: {
  locale: Locale;
  memberId: string;
  canAdjust: boolean;
  api?: Pick<typeof classesApi, 'balances' | 'adjust'>;
}) {
  const L = pick(locale);
  const { data: items, error: loadError, reload: load } = useLoad(memberId, async () => (await api.balances(memberId)).packages);
  const [target, setTarget] = useState<string | null>(null);
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [review, setReview] = useState(false);
  const act = useAction();

  const n = Number(delta);
  const valid = /^-?\d{1,4}$/.test(delta) && n !== 0 && reason.trim().length > 0;

  async function apply(pkg: MemberPackage) {
    const body = { sessionDelta: n, reasonCode: 'staff_correction', reasonText: reason.trim() };
    const res = await act.run(`${pkg.id}|${n}|${body.reasonText}`, (key) => api.adjust(pkg.id, body, key));
    if (res) {
      setTarget(null);
      setReview(false);
      setDelta('');
      setReason('');
      load();
    }
  }

  if (loadError) return <ErrorNotice error={loadError} locale={locale} onRetry={load} />;
  if (items === null) return <p className="help-text">{common(locale).loading}…</p>;
  if (items.length === 0) return <p className="help-text">{L('该学员在本馆没有课包。', 'No packages at this venue.')}</p>;
  return (
    <ul className="lines">
      {items.map((p) => (
        <li key={p.id} className="pkg">
          <span>
            <b>{p.name ?? L('课包', 'Package')}</b> · {L('剩余', 'Left')} <b className="num">{p.sessionBalance}</b> · {L('有效期至', 'until')} {formatDateLabel(todayShanghai(new Date(p.expiresAt)), locale, false)}
          </span>
          {canAdjust && p.status === 'active' && target !== p.id ? (
            <button type="button" className="btn btn-sm" onClick={() => { setTarget(p.id); setReview(false); act.clear(); }}>{L('调整次数', 'Adjust')}</button>
          ) : null}
          {target === p.id ? (
            <div className="pkg-edit">
              <div className="field-row">
                <label className="field">
                  <span>{L('增减次数（负数为扣除）', 'Change (negative deducts)')}</span>
                  <input inputMode="numeric" value={delta} onChange={(e) => { setDelta(e.target.value.trim()); setReview(false); }} />
                </label>
                <label className="field">
                  <span>{L('原因', 'Reason')}</span>
                  <input value={reason} maxLength={200} onChange={(e) => { setReason(e.target.value); setReview(false); }} />
                </label>
              </div>
              {review ? (
                <p className="notice notice-warn" role="status">
                  {L(`剩余次数将从 ${p.sessionBalance} 变为 ${p.sessionBalance + n}。这会记入台账，不能撤销。`, `Balance goes from ${p.sessionBalance} to ${p.sessionBalance + n}. It is written to the ledger and cannot be undone.`)}
                </p>
              ) : null}
              <div className="actions">
                <button type="button" className="btn btn-sm" onClick={() => setTarget(null)}>{common(locale).cancel}</button>
                {review ? (
                  <button type="button" className="btn btn-sm btn-danger" disabled={act.busy} onClick={() => void apply(p)}>{L('确认调整', 'Confirm change')}</button>
                ) : (
                  <button type="button" className="btn btn-sm btn-primary" disabled={!valid} onClick={() => setReview(true)}>{L('下一步', 'Review')}</button>
                )}
              </div>
              {act.error ? <ErrorNotice error={act.error} locale={locale} /> : null}
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
