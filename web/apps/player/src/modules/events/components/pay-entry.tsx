'use client';

import { useClock } from '@/lib/use-clock';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Button, FormError } from '@/components/ui';
import { clock, yuan } from '@/modules/booking/lib/logic';
import { useWrite } from '../lib/use-write';

/**
 * Pays one registration through the ordinary order and pay pages. A live order is resumed; otherwise one is
 * created. The order page shows the amount the server charges.
 */
export function PayEntry({
  registrationId,
  orderId,
  totalFen,
  count = 1,
  expiresAt,
  auto = false,
  label,
}: {
  registrationId: string;
  orderId?: string | null;
  totalFen: number;
  count?: number;
  expiresAt?: string | null;
  /** Go to payment at once, right after signing up. */
  auto?: boolean;
  /** Which event and how much, where several payments can be listed together. */
  label?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const write = useWrite();
  const now = useClock(1_000);
  const deadline = expiresAt ? Date.parse(expiresAt) : null;
  const over = deadline !== null && now > 0 && now >= deadline;


  async function pay() {
    if (orderId) return router.push(`/order/${orderId}`);
    const result = await write.send<{ id: string }>('orders', { lines: [{ type: 'event_entry', refId: registrationId, quantity: 1 }] });
    if (result?.ok) router.push(`/order/${result.data.id}`);
  }

  useEffect(() => {
    if (auto) void pay();
    // Once, when mounted: a failure leaves the button for a retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="ev-pay">
      {label ? <b>{label}</b> : null}
      {/* The device clock may be wrong, so the button stays and the server has the last word. */}
      {over ? <p role="status">{t('ev.pay.released')}</p> : null}
      <Button busy={write.busy} onClick={pay}>
        {orderId ? t('ev.pay.resume') : t(count > 1 ? 'ev.pay.count' : 'ev.pay', { price: yuan(totalFen), n: count })}
      </Button>
      {deadline !== null && now > 0 && !over ? (
        <span className="soft num">{t('ev.pay.left', { time: clock(deadline - now) })}</span>
      ) : null}
      <FormError error={write.error} />
    </div>
  );
}
