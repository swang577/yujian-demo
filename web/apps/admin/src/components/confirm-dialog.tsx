'use client';

import type { Locale } from '@aiyundong/ui';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '@/lib/auth-client';
import { describeAdminError } from '@/lib/console-errors';
import type { Described } from '@/lib/error-messages';
import { isSessionEnded, sessionEndReason } from '@/lib/error-messages';
import type { Plan } from '@/lib/forms';
import { formatFen } from '@/lib/money';
import { clearRefundLock, readRefundLock, writeRefundLock } from '@/lib/refund-lock';
import type { AuditList } from '@/lib/views';

export function goToLogin(code: string) {
  const here = `${window.location.pathname}${window.location.search}`;
  window.location.assign(`/login?reason=${sessionEndReason(code)}&next=${encodeURIComponent(here)}`);
}

/**
 * The confirm step in front of every write. It owns one idempotency key for its whole life, so a retry
 * after a failure is the same action to the backend (refunds included: the backend honours the key). Refunds
 * still get one attempt per dialog, and a failure leaves the refund lock in place. Mount it only while a
 * plan is pending.
 */
export function ConfirmDialog({
  plan,
  locale,
  onClose,
  onDone,
  onFail,
  idempotencyKey,
}: {
  plan: Plan;
  locale: Locale;
  onClose: () => void;
  onDone: (data: unknown) => void;
  onFail?: (code?: string) => void;
  /** Kept by the caller so that closing and reopening the same action does not start a new one. */
  idempotencyKey?: string;
}) {
  const en = locale === 'en';
  const ref = useRef<HTMLDialogElement>(null);
  const key = useRef<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Described | null>(null);
  const [locked, setLocked] = useState(false);
  const [ticked, setTicked] = useState(false);
  /** Earlier console refunds of this order; undefined while loading, null if the read failed. */
  const [prior, setPrior] = useState<number[] | null | undefined>(undefined);
  const orderId = plan.refund?.orderId;

  useEffect(() => {
    if (!orderId) return;
    let live = true;
    void callApi<AuditList>({ method: 'GET', path: `/api/bff/admin/audit-log?action=admin.refund_created&tenant=${encodeURIComponent(orderId)}&limit=50` }).then((result) => {
      if (!live) return;
      const entries = result.ok ? result.data?.entries : null;
      setPrior(Array.isArray(entries) ? entries.map((e) => Number((e.metadata as { amountFen?: unknown } | null)?.amountFen) || 0) : null);
    });
    return () => {
      live = false;
    };
  }, [orderId]);

  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement as HTMLElement | null;
    // jsdom has no showModal.
    if (dialog?.showModal) dialog.showModal();
    else dialog?.setAttribute('open', '');
    return () => opener?.focus();
  }, []);

  function lockedError(): Described {
    return en
      ? { message: 'Refund locked: the outcome of a refund is unknown.', hint: 'Close this, check the audit log, then re-open the refund form.' }
      : { message: '退款已锁定：有一笔退款结果未知。', hint: '请关闭本窗口，核对审计记录后重新打开退款表单。' };
  }

  async function confirm() {
    if (plan.refund) {
      // Another tab may have sent one since this dialog opened.
      if (readRefundLock()) {
        setError(lockedError());
        setLocked(true);
        onFail?.();
        return;
      }
      writeRefundLock(plan.refund);
    }
    key.current ||= idempotencyKey ?? crypto.randomUUID();
    setBusy(true);
    setError(null);
    const result = await callApi(plan.request, key.current);
    if (result.ok) return onDone(result.data);
    if (isSessionEnded(result.code)) {
      // Refused at sign-in level, so nothing was executed.
      if (plan.refund) clearRefundLock();
      return goToLogin(result.code);
    }
    const described = describeAdminError(result.code, locale);
    if (plan.refund) {
      if (result.code === 'REFUND_IN_PROGRESS' && result.pendingFen) {
        // This amount was rejected. An earlier refund may still settle independently.
        clearRefundLock();
        setError({ message: described.message + ' ' + formatFen(result.pendingFen), hint: described.hint });
      } else setError({ message: described.message, hint: `${lockedError().hint} ${en ? 'Do not assume the money stayed.' : '不要假定款项没有退出。'}` });
      setLocked(true);
      onFail?.();
    } else {
      setError(described);
      onFail?.(result.code);
    }
    setBusy(false);
  }

  return (
    <dialog
      ref={ref}
      className="dialog confirm"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-desc"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="confirm-title">{plan.title}</h2>
      <p id="confirm-desc">{plan.consequence}</p>
      {orderId ? (
        <p className="notice notice-info" data-prior>
          {prior === undefined
            ? en ? 'Loading earlier refunds…' : '正在读取历史退款…'
            : prior === null
              ? en ? 'Could not read earlier refunds for this order. Check the audit log first.' : '无法读取该订单的历史退款，请先核对审计记录。'
              : prior.length === 0
                ? en ? 'No earlier console refunds recorded for this order.' : '该订单没有后台退款记录。'
                : en
                  ? `Already requested from the console: ${prior.length} time(s), ${formatFen(prior.reduce((a, b) => a + b, 0))} in total (some may still be pending).`
                  : `该订单后台已发起退款 ${prior.length} 次，合计 ${formatFen(prior.reduce((a, b) => a + b, 0))}（可能尚未全部到账）。`}
        </p>
      ) : null}
      {plan.acknowledge ? (
        <label className="check">
          <input type="checkbox" name="acknowledge" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
          <span>{plan.acknowledge}</span>
        </label>
      ) : null}
      <div aria-live="assertive">
        {error ? (
          <div className="notice notice-err" role="alert">
            <b>{error.message}</b>
            {error.hint}
          </div>
        ) : null}
      </div>
      <div className="actions">
        <button type="button" className="btn o sm" onClick={onClose} disabled={busy} autoFocus>
          {locked ? (en ? 'Close' : '关闭') : en ? 'Cancel' : '取消'}
        </button>
        <button type="button" className={`btn sm${plan.danger ? ' danger' : ''}`} onClick={confirm} disabled={busy || locked || (Boolean(plan.acknowledge) && !ticked)}>
          {busy ? (en ? 'Working…' : '处理中…') : plan.confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
