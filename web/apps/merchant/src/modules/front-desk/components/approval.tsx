'use client';

import { useState } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatFen, parseYuanToFen } from '@/lib/money';
import { useAction } from '@/lib/use-action';
import { frontDeskApi } from '../lib/api';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Front desk side: show the order id to hand to a manager and take the approval id back. */
export function ApprovalField({ locale, orderId, value, onChange }: { locale: Locale; orderId: string; value: string; onChange: (v: string) => void }) {
  const L = pick(locale);
  return (
    <div className="notice notice-warn">
      <p>{L('超过前台收款上限 ¥2,000。请经理或业主在“前台”页的“超额收款审批”中为此订单审批：', 'Above the ¥2,000 front-desk limit. Ask a manager or owner to approve this order on the Front desk page:')} <code>{orderId}</code></p>
      <label className="field">
        <span>{L('审批编号', 'Approval id')}</span>
        <input autoComplete="off" value={value} maxLength={36} onChange={(e) => onChange(e.target.value.trim())} />
      </label>
    </div>
  );
}

/** Manager side: approve one order for one amount. */
export function ApprovalCard({ locale, api = frontDeskApi }: { locale: Locale; api?: Pick<typeof frontDeskApi, 'approve'> }) {
  const L = pick(locale);
  const [orderId, setOrderId] = useState('');
  const [amount, setAmount] = useState('');
  const [approval, setApproval] = useState<{ id: string; fen: number } | null>(null);
  const act = useAction();
  const fen = parseYuanToFen(amount);
  const valid = UUID.test(orderId) && fen !== null && fen > 0;

  async function submit() {
    if (!valid) return;
    setApproval(null);
    const res = await act.run(`${orderId}|${fen}`, (key) => api.approve({ orderId, amountFen: fen }, key));
    if (res) setApproval({ id: res.value.approvalId, fen });
  }

  return (
    <section className="panel">
      <h2>{L('超额收款审批', 'Approve a large payment')}</h2>
      <p className="sub">{L('前台收款超过 ¥2,000 时，由经理或业主为该订单批准一次。金额必须与订单一致。', 'When the desk takes more than ¥2,000, approve that order once. The amount must match the order.')}</p>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="field-row">
          <label className="field"><span>{L('订单编号', 'Order id')}</span><input autoComplete="off" value={orderId} maxLength={36} onChange={(e) => { setOrderId(e.target.value.trim()); setApproval(null); }} /></label>
          <label className="field"><span>{L('金额（元）', 'Amount (CNY)')}</span><input inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setApproval(null); }} /></label>
        </div>
        <button type="submit" className="btn" disabled={!valid || act.busy}>{L('批准', 'Approve')}</button>
      </form>
      <div aria-live="polite">{approval ? <p className="notice notice-ok">{L('已批准', 'Approved')} {formatFen(approval.fen)}。{L('审批编号', 'Approval id')}: <code>{approval.id}</code></p> : null}</div>
      {act.error ? <ErrorNotice error={act.error} locale={locale} /> : null}
    </section>
  );
}
