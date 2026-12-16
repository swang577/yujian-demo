'use client';

import type { Locale } from '@aiyundong/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { decisionPlan, type Decision, type Plan } from '@/lib/forms';
import { ConfirmDialog } from './confirm-dialog';

export function DecisionPanel({ tenantId, name, locale }: { tenantId: string; name: string; locale: Locale }) {
  const en = locale === 'en';
  const router = useRouter();
  const [notes, setNotes] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState('');
  // The merchant status is updated by a backend event a moment later, so a refresh can still say "submitted".
  const [recorded, setRecorded] = useState('');

  function ask(decision: Decision) {
    const built = decisionPlan(tenantId, name, decision, notes, locale);
    setError(built.ok ? '' : built.error);
    if (built.ok) setPlan(built.plan);
  }

  if (recorded) {
    return (
      <p className="notice notice-ok" role="status">
        <b>
          {en ? 'Decision recorded: ' : '审核决定已记录：'}
          {recorded}
        </b>
        {en ? 'The merchant status updates within a few seconds. ' : '商户状态会在几秒内更新。'}
        <a href="/merchants">{en ? 'Back to the queue' : '返回列表'}</a>
      </p>
    );
  }

  return (
    <div className="form">
      <div className="field">
        <label htmlFor="notes">{en ? 'Notes (required to reject or suspend)' : '审核备注（驳回或暂停时必填）'}</label>
        <textarea id="notes" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      {error ? (
        <div className="notice notice-err" role="alert">
          {error}
        </div>
      ) : null}
      <div className="actions start">
        <button type="button" className="btn sm" onClick={() => ask('approve')}>
          {en ? 'Approve' : '通过'}
        </button>
        <button type="button" className="btn o sm" onClick={() => ask('reject')}>
          {en ? 'Reject' : '驳回'}
        </button>
        <button type="button" className="btn o sm danger-text" onClick={() => ask('suspend')}>
          {en ? 'Suspend' : '暂停'}
        </button>
      </div>
      {plan ? (
        <ConfirmDialog
          plan={plan}
          locale={locale}
          onClose={() => setPlan(null)}
          onDone={() => {
            setRecorded(plan.title);
            setPlan(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
