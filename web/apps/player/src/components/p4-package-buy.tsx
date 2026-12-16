'use client';

import './svc.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useI18n } from './i18n-provider';
import { Button, Dialog, FormError } from './ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { yuan } from '@/lib/svc-types';
import { isOrder } from '@/modules/booking/lib/types';
import type { EnrolViewer } from './svc-enrol';

type Props = {
  product: { id: string; name: string; priceFen: number };
  viewer: EnrolViewer;
  path: string;
  /** Set when buying again for a member who already holds this package. */
  renew?: { memberPackageId: string; memberId: string };
};

/** Quote, then an order with a `package_purchase` line; payment happens on the order page. */
export function PackageBuy({ product, viewer, path, renew }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [memberId, setMemberId] = useState(renew?.memberId ?? viewer.activeMemberId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const quoted = useRef<{ memberId: string; refId: string } | null>(null);
  const label = renew ? t('p4.pkg.renew') : t('svc.pkg.buy');

  if (!viewer.signedIn) {
    return <Link href={`/login?next=${encodeURIComponent(path)}`} className="btn sm o">{label}</Link>;
  }

  async function buy() {
    if (!memberId || busy) return;
    setBusy(true);
    setError(null);
    if (quoted.current?.memberId !== memberId) {
      const quote = await apiRequest<{ refId: string }>('POST', 'packages/purchase-quote', {
        productId: product.id,
        memberId,
        ...(renew ? { previousMemberPackageId: renew.memberPackageId } : {}),
      });
      if (!quote.ok) return failed(quote.error);
      quoted.current = { memberId, refId: quote.data.refId };
    }
    const { refId } = quoted.current;
    const order = await apiRequest('POST', 'orders', { lines: [{ type: 'package_purchase', refId, quantity: 1 }] }, { idempotencyKey: refId, guard: isOrder });
    if (!order.ok) return failed(order.error);
    router.push(`/order/${order.data.id}`);
  }

  function failed(e: ApiError) {
    setError(e);
    setBusy(false);
    if (e.code !== 'NETWORK') quoted.current = null;
  }

  return (
    <>
      <button type="button" className="btn sm o" onClick={() => { setError(null); setOpen(true); }}>{label}</button>
      <Dialog
        open={open}
        title={t(renew ? 'p4.pkg.renewTitle' : 'p4.pkg.title')}
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>{t('common.cancel')}</Button>
            <Button onClick={() => void buy()} busy={busy} disabled={!memberId}>{t('p4.pkg.go')}</Button>
          </>
        }
      >
        <p>{t('p4.pkg.body', { name: product.name, price: yuan(product.priceFen) })}</p>
        {viewer.members.length > 0 ? (
          <div className="svc-form">
            <label>
              {t('p4.pkg.member')}
              <select value={memberId} disabled={Boolean(renew)} onChange={(e) => { setMemberId(e.target.value); setError(null); }}>
                {viewer.members.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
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
    </>
  );
}
