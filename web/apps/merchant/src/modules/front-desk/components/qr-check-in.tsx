'use client';

import { useState } from 'react';
import { ApiError } from '@/lib/bff-client';
import { ConfirmDialog } from '@/components/confirm-dialog';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { useAction } from '@/lib/use-action';
import { frontDeskApi } from '../lib/api';
import { qrClaims, tokenFromQr } from '../lib/qr';

/** Check-in from the customer's QR code (court, private lesson or class). Success only on the backend's word. */
export function QrCheckIn({
  locale,
  open,
  onClose,
  onDone,
  api = frontDeskApi,
}: {
  locale: Locale;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  api?: Pick<typeof frontDeskApi, 'courtCheckIn' | 'classQrCheckIn' | 'lessonQrCheckIn'>;
}) {
  const L = pick(locale);
  const act = useAction();
  const [text, setText] = useState('');
  const [ok, setOk] = useState(false);
  const token = tokenFromQr(text);

  function close() {
    act.clear();
    setText('');
    setOk(false);
    onClose();
  }

  async function submit() {
    if (!token) return;
    const claims = qrClaims(token);
    const res = await act.run(token, async (key) => {
      if (claims?.kind === 'class') {
        await api.classQrCheckIn(token, key);
        return { status: 'checked_in' };
      }
      try {
        return await api.courtCheckIn(token, key);
      } catch (e) {
        // court and lesson codes carry the same kind of id: a code the court side rejects may be a lesson
        if (claims?.kind === 'booking' && e instanceof ApiError && e.code === 'CHECKIN_INVALID') {
          return api.lessonQrCheckIn(claims.bookingId, token, key);
        }
        throw e;
      }
    });
    if (res?.value.status === 'checked_in') {
      setOk(true);
      setText('');
      onDone();
    }
  }

  return (
    <ConfirmDialog
      locale={locale}
      open={open}
      title={L('扫码签到', 'Check in by QR')}
      confirmLabel={L('签到', 'Check in')}
      busy={act.busy}
      disabled={!token}
      error={act.error}
      onConfirm={() => void submit()}
      onClose={close}
    >
      <p className="help-text">
        {L(
          '场地、私教、班课的签到码都可以：用扫码枪扫，或粘贴二维码内容。日班表不含场地订单号，因此场地订单不能在列表里直接点签到。',
          "Court, lesson and class codes all work: scan or paste. The day sheet has no court booking id, so court rows cannot be checked in from the list.",
        )}
      </p>
      <label className="field">
        <span>{L('二维码内容', 'QR code text')}</span>
        <textarea rows={3} value={text} onChange={(e) => { setText(e.target.value); setOk(false); act.clear(); }} />
      </label>
      {text.trim() && !token ? <small className="err" role="alert">{L('这不是有效的签到二维码内容', 'This is not a check-in code')}</small> : null}
      <div aria-live="polite">{ok ? <div className="notice notice-ok">{L('已签到', 'Checked in')}</div> : null}</div>
    </ConfirmDialog>
  );
}
