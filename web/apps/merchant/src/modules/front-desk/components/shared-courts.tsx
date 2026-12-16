'use client';

import { useState } from 'react';
import { Dialog } from '@/components/dialog';
import { LoadState } from '@/components/load-state';
import { bff } from '@/lib/bff-client';
import { common, type Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatFen } from '@/lib/money';
import { formatInstant, hhmm } from '@/lib/shanghai';
import { useLoad } from '@/lib/use-load';

type Row = { bookingId: string; resourceName: string; startAt: string; endAt: string };
type Open = Row & { shareFen: number; placesLeft: number };
type Listing = Row & { priceFen: number; originalFen: number };
type Detail = {
  sharing: { open: boolean; places: number | null; partySize: number | null; taken: number; shareFen: number | null; returnedFen: number; awaitingReturnFen: number };
  listing: { priceFen: number } | null;
  transferredAt: string | null;
  participants: Array<{ id: string; kind: string; status: string; amountFen: number; forChild: boolean }>;
};

export const sharedApi = {
  open: (locationId: string) => bff<{ bookings: Open[] }>('GET', `court-booking/venues/${locationId}/open-shares`),
  listings: (locationId: string) => bff<{ bookings: Listing[] }>('GET', `court-booking/venues/${locationId}/listings`),
  detail: (bookingId: string) => bff<Detail>('GET', `court-booking/bookings/${bookingId}/sharing`),
};

/** Courts customers are sharing (拼场) or passing on (转让). Read only: customers run both. */
export function SharedCourts({ locale, locationId, api = sharedApi }: { locale: Locale; locationId: string; api?: typeof sharedApi }) {
  const L = pick(locale);
  const [shown, setShown] = useState<string | null>(null);
  const data = useLoad(locationId, async () => {
    const [a, b] = await Promise.all([api.open(locationId), api.listings(locationId)]);
    return { open: a.bookings, listings: b.bookings };
  });
  const detail = useLoad(shown, () => api.detail(shown!));
  const rows = [
    ...(data.data?.open ?? []).map((r) => ({ ...r, kind: L('拼场', 'Sharing'), info: L(`每人 ${formatFen(r.shareFen)}，余 ${r.placesLeft} 位`, `${formatFen(r.shareFen)} each, ${r.placesLeft} left`) })),
    ...(data.data?.listings ?? []).map((r) => ({ ...r, kind: L('转让', 'Transfer'), info: L(`售价 ${formatFen(r.priceFen)}（原 ${formatFen(r.originalFen)}）`, `${formatFen(r.priceFen)} (was ${formatFen(r.originalFen)})`) })),
  ].sort((a, b) => a.startAt.localeCompare(b.startAt));

  return (
    <section className="panel">
      <h2>{L('拼场与转让', 'Shared and listed courts')}</h2>
      <p className="sub">{L('客户在用户端发起；场馆取消时所有参与者全额退款。', 'Customers run these; a venue cancellation refunds everyone in full.')}</p>
      <LoadState locale={locale} loading={data.loading} error={data.error} onRetry={data.reload} has={data.data !== null} />
      {data.data && rows.length === 0 ? <p className="help-text">{L('目前没有在招募或转让的场地。', 'Nothing open right now.')}</p> : null}
      {rows.length > 0 ? (
        <ul className="lines">
          {rows.map((r) => (
            <li key={`${r.kind}${r.bookingId}`} className="actions spread">
              <span><span className="chip chip-plat">{r.kind}</span> <b>{r.resourceName}</b> <span className="num">{formatInstant(r.startAt, locale)}–{hhmm(r.endAt)}</span> · {r.info}</span>
              <span className="actions">
                <button type="button" className="btn btn-sm" onClick={() => setShown(r.bookingId)}>{L('详情', 'Details')}</button>
                <a className="btn btn-sm" href={`/front-desk?type=court_booking&booking=${r.bookingId}`}>{L('办理', 'Open')}</a>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <Dialog open={shown !== null} title={L('拼场 / 转让详情', 'Sharing details')} closeLabel={common(locale).close} onClose={() => setShown(null)}>
        <LoadState locale={locale} loading={detail.loading} error={detail.error} onRetry={detail.reload} has={detail.data !== null} />
        {detail.data ? (
          <>
            <dl className="kv">
              <dt>{L('拼场名额', 'Places')}</dt><dd className="num">{detail.data.sharing.taken} / {detail.data.sharing.places ?? '—'}</dd>
              <dt>{L('已返还发起人', 'Returned to organiser')}</dt><dd className="num">{formatFen(detail.data.sharing.returnedFen)}</dd>
              <dt>{L('待返还', 'Pending return')}</dt><dd className="num">{formatFen(detail.data.sharing.awaitingReturnFen)}</dd>
              {detail.data.listing ? <><dt>{L('转让价', 'Listed at')}</dt><dd className="num">{formatFen(detail.data.listing.priceFen)}</dd></> : null}
            </dl>
            <ul className="lines">
              {detail.data.participants.map((p) => <li key={p.id}>{p.kind === 'transfer' ? L('买家', 'Buyer') : L('球友', 'Player')}{p.forChild ? L('（儿童）', ' (child)') : ''} · <span className="num">{formatFen(p.amountFen)}</span> · {p.status}</li>)}
            </ul>
          </>
        ) : null}
      </Dialog>
    </section>
  );
}
