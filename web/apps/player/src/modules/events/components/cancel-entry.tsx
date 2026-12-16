'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import type { EntryStatus } from '../lib/types';
import { Button, Dialog, FormError } from '@/components/ui';
import { yuan } from '@/modules/booking/lib/logic';
import { useWrite } from '../lib/use-write';

/**
 * Cancel one signup. W8: the confirm step says what happens to money and to the place, and
 * `acknowledgeNoRefund` is sent only after the "no refund" wording was on screen.
 */
export function CancelEntry({
  entryId,
  name,
  waitlisted,
  paidFen = 0,
  refundFen = 0,
  feeFen = 0,
  status,
  payer = true,
  pair = false,
  tournament = false,
}: {
  entryId: string;
  name: string;
  waitlisted: boolean;
  /** Fee already paid for this entry; 0 for free or unpaid ones. */
  paidFen?: number;
  /** What the server says a cancel now returns. */
  refundFen?: number;
  /** The entry's fee, whether or not it has been paid. */
  feeFen?: number;
  status?: EntryStatus;
  /** False for a partner who did not register: a refund goes to the other person. */
  payer?: boolean;
  /** A pair entry ends for both players. */
  pair?: boolean;
  tournament?: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  /** The cutoff passed after the page loaded: ask again with the no-refund wording. */
  const [late, setLate] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const write = useWrite();
  const label = t(waitlisted ? 'games.cancel.leave' : 'games.cancel');
  const forfeits = paidFen > 0 && (late || refundFen === 0);

  async function confirm() {
    const result = await write.send<{ refundFen?: number }>(`events/entries/${entryId}/cancel`, { acknowledgeNoRefund: forfeits });
    if (result?.ok) {
      if (paidFen > 0) return setDone(result.data?.refundFen ?? 0);
      setOpen(false);
      router.refresh();
    } else if (result?.error.code === 'REFUND_ACK_REQUIRED') {
      setLate(true);
    }
  }
  const close = () => {
    setOpen(false);
    write.clear();
    if (done !== null) router.refresh();
  };
  const freeKey = tournament ? 'ev.cancel.free' : 'games.cancel.body';
  // Nothing was charged yet, but the fee is real: an invitation has no order, a held or offered place may have one.
  const unpaidKey = status === 'invited' ? 'ev.cancel.unpaid' : 'ev.cancel.unpaid.order';
  const money = forfeits
    ? t('ev.cancel.none', { price: yuan(paidFen) })
    : paidFen > 0
      ? t(payer ? 'ev.cancel.refund' : 'ev.cancel.refund.payer', { price: yuan(refundFen) })
      : t(waitlisted ? 'games.cancel.waitBody' : feeFen > 0 ? unpaidKey : freeKey);
  const body = pair ? `${money}${t('ev.cancel.pair')}` : money;

  return (
    <>
      <button type="button" className="btn o" aria-label={`${label} ${name}`} onClick={() => setOpen(true)}>
        {label}
      </button>
      <Dialog
        open={open}
        title={t('games.cancel.title', { name })}
        onClose={close}
        footer={
          done !== null ? (
            <Button onClick={close}>{t('ev.close')}</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={close} disabled={write.busy}>
                {t('games.keep')}
              </Button>
              <Button variant="danger" busy={write.busy} onClick={confirm}>
                {t(forfeits ? 'ev.cancel.none.confirm' : 'games.cancel.confirm')}
              </Button>
            </>
          )
        }
      >
        <p aria-live="polite">{done === null ? body : done > 0 ? t('ev.cancel.done.refund', { price: yuan(done) }) : t('ev.cancel.done.none')}</p>
        {done === null && write.error?.code !== 'REFUND_ACK_REQUIRED' ? <FormError error={write.error} /> : null}
      </Dialog>
    </>
  );
}
