import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { formatDateTime } from '@/lib/time';
import { isUuid } from '@/lib/uuid';
import { renewOn401 } from '@/modules/booking/lib/data';
import { yuan } from '@/modules/booking/lib/logic';
import { JobActions } from '@/modules/stringing/components/job-actions';
import { isJob } from '@/modules/stringing/lib/types';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('store.str.title');

export default async function StringingJobPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, { t, locale }] = await Promise.all([params, getI18n()]);
  if (!isUuid(id)) notFound();
  const result = renewOn401(await serverGet(`stringing/orders/${id}`, isJob), `/stringing/${id}`);
  if (!result.ok) {
    if (result.status === 404 || result.status === 403) notFound();
    return <div className="wrap"><ServerError error={result.error} /></div>;
  }
  const job = result.data;
  const at = (label: string, value: string | null): Array<[string, string]> => (value ? [[label, formatDateTime(value, locale)]] : []);
  const rows: Array<[string, string]> = [
    [t('bk.detail.status'), t(`store.str.status.${job.status}`)],
    [t('store.str.racket'), job.racketDescription],
    [t('store.str.string'), `${job.stringName} · ${job.tensionLbs} lbs`],
    [t('bx.booking.paidWith'), t(`bx.pay.${job.payMethod}`)],
    [t('bk.order.amount'), yuan(job.totalFen)],
    ...(job.refundedFen > 0 ? [[t('bk.detail.refunded'), yuan(job.refundedFen)] as [string, string]] : []),
    ...(job.refundPendingFen > 0 ? [[t('bx.refund.pending'), yuan(job.refundPendingFen)] as [string, string]] : []),
    ...at(t('store.str.dropOffBy'), job.status === 'paid' ? job.dropOffBy : null),
    ...at(t('store.str.dueAt'), job.dueAt),
    ...at(t('store.str.collectBy'), job.status === 'ready' ? job.collectBy : null),
  ];
  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/stringing">{t('store.str.title')}</Link> / {job.locationName}
      </div>
      <div className="res">
        <div className="sec">
          <h1 className="booking-h">{job.locationName}</h1>
          {rows.map(([k, v]) => (
            <div className="src" key={k}>
              {k}
              <span style={{ color: 'var(--ink)' }}>{v}</span>
            </div>
          ))}
          {job.status === 'ready' ? (
            <p className="booking-note" role="status">
              {t('store.str.codeSms')}
              {job.pickupCode ? <b className="num" style={{ fontSize: 24, display: 'block' }}>{job.pickupCode}</b> : null}
            </p>
          ) : null}
        </div>
        <div className="sec">
          <JobActions job={job} />
        </div>
      </div>
    </div>
  );
}
