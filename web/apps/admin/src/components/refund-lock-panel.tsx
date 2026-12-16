'use client';

import type { Locale } from '@aiyundong/ui';
import { useState } from 'react';
import { formatFen } from '@/lib/money';
import type { RefundLock } from '@/lib/refund-lock';

/** Shown instead of a usable refund form until the admin has checked what really happened. */
export function RefundLockPanel({ lock, locale, onReopen }: { lock: RefundLock; locale: Locale; onReopen: () => void }) {
  const en = locale === 'en';
  const [opened, setOpened] = useState(false);
  const [checked, setChecked] = useState(false);
  const asked = formatFen(lock.amountFen);
  const returned = typeof lock.returnedFen === 'number' ? formatFen(lock.returnedFen) : null;

  let headline: string;
  if (returned) {
    headline = en
      ? `WARNING: you asked to refund ${asked} but the backend refunded ${returned}.`
      : `警告：你申请退款 ${asked}，后端实际退款 ${returned}。`;
  } else if (lock.returnedFen === null) {
    headline = en ? `WARNING: the backend did not confirm the amount of the ${asked} refund.` : `警告：后端没有确认 ${asked} 退款的实际金额。`;
  } else {
    headline = en ? `The outcome of the ${asked} refund is unknown. Do not retry yet.` : `${asked} 的退款结果未知，请勿直接重试。`;
  }

  return (
    <div className="notice notice-err" role="alert" data-refund-lock>
      <b>{headline}</b>
      <p>
        {en ? 'Order ' : '订单 '}
        <code>{lock.orderId}</code>
        {en
          ? '. Money may already have moved. A missing audit entry does not prove otherwise: check the payment provider too. An unfinished refund may be resumed with its original amount.'
          : '。款项可能已经退出。审计记录中没有条目并不代表没有退款，请同时核对支付渠道。未完成的退款可能按原金额继续执行。'}
      </p>
      <p>
        <a href={`/audit?action=admin.refund_created&tenant=${encodeURIComponent(lock.orderId)}`} target="_blank" rel="noopener" onClick={() => setOpened(true)}>
          {en ? 'Open the audit log for this order' : '打开该订单的审计记录'}
        </a>
      </p>
      <label className="check">
        <input type="checkbox" name="auditChecked" checked={checked} disabled={!opened} onChange={(e) => setChecked(e.target.checked)} />
        <span>{en ? 'I checked the audit log and the payment records for this order' : '我已核对该订单的审计记录和支付记录'}</span>
      </label>
      <button type="button" className="btn o sm" disabled={!opened || !checked} onClick={onReopen}>
        {en ? 'Re-open the refund form' : '重新打开退款表单'}
      </button>
    </div>
  );
}
