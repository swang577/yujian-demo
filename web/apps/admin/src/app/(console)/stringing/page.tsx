import { ActionForm } from '@/components/action-form';
import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { formatShanghai } from '@/lib/format';
import { isUuid } from '@/lib/forms';
import { formatFen } from '@/lib/money';
import { STRINGING_STATUS, labelOf, query, stringingCancellable, type StringingOrder, type StringingVenue } from '@/lib/ops';
import { openSection } from '@/lib/section-gate';

export const dynamic = 'force-dynamic';

export default async function StringingPage({ searchParams }: { searchParams: Promise<{ tenantId?: string; status?: string; cursor?: string }> }) {
  const { locale, en, title, allowed, read } = await openSection('stringing');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const params = await searchParams;
  const tenantId = params.tenantId && isUuid(params.tenantId) ? params.tenantId : '';
  const status = params.status && params.status in STRINGING_STATUS ? params.status : '';
  const [venues, orders] = await Promise.all([
    read<{ items: StringingVenue[] }>(`/v1/admin/stringing/venues?${query({ tenantId })}`),
    read<{ items: StringingOrder[]; nextCursor: string | null }>(`/v1/admin/stringing/orders?${query({ tenantId, status, cursor: params.cursor, limit: 30 })}`),
  ]);
  return (
    <>
      <PageHead title={title} sub={en ? 'Venues that string rackets, and their orders' : '提供穿线服务的场馆与订单'} />
      <section className="sec" aria-labelledby="sv-h">
        <div className="sh">
          <h2 id="sv-h">{en ? 'Venues' : '场馆'}</h2>
          {tenantId ? <a href="/stringing">{en ? 'Show all venues' : '查看全部场馆'}</a> : null}
        </div>
        {!venues.ok ? (
          <LoadError code={venues.code} locale={locale} retry="/stringing" />
        ) : venues.data.items.length === 0 ? (
          <Empty title={en ? 'No venue offers stringing yet' : '还没有场馆开通穿线'} />
        ) : (
          <ul className="rows top">
            {venues.data.items.map((venue) => (
              <li key={venue.locationId}>
                <div>
                  <b>{venue.locationName}</b>{' '}
                  <span className={`tag ${venue.suspended ? 'r' : venue.enabled ? 'g' : ''}`}>
                    {venue.suspended ? (en ? 'Suspended by platform' : '平台已暂停') : venue.enabled ? (en ? 'Taking orders' : '接单中') : en ? 'Off (venue)' : '场馆未开启'}
                  </span>
                  <div className="sub">
                    {en ? 'Labour ' : '工费 '}
                    <span className="num">{formatFen(venue.labourFeeFen)}</span> · {en ? `${venue.turnaroundHours} h turnaround` : `${venue.turnaroundHours} 小时交拍`} ·{' '}
                    <a href={`/stringing?tenantId=${venue.tenantId}`}>{en ? 'Only this merchant' : '只看该商户'}</a>
                  </div>
                  <details className="op">
                    <summary>{venue.suspended ? (en ? 'Restore' : '恢复接单') : en ? 'Suspend' : '暂停接单'}</summary>
                    <ActionForm
                      key={`${venue.locationId}-${venue.suspended}`}
                      id={venue.suspended ? 'stringingRestore' : 'stringingSuspend'}
                      locale={locale}
                      context={{ id: venue.locationId, name: venue.locationName }}
                    />
                  </details>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="sec" aria-labelledby="so-h">
        <div className="sh">
          <h2 id="so-h">{en ? 'Orders' : '订单'}</h2>
        </div>
        <form className="filters" action="/stringing" method="get">
          {tenantId ? <input type="hidden" name="tenantId" value={tenantId} /> : null}
          <div className="field">
            <label htmlFor="so-status">{en ? 'Status' : '状态'}</label>
            <select id="so-status" name="status" defaultValue={status}>
              <option value="">{en ? 'All' : '全部'}</option>
              {Object.entries(STRINGING_STATUS).map(([value, text]) => (
                <option key={value} value={value}>
                  {text[locale]}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn sm">
            {en ? 'Filter' : '筛选'}
          </button>
        </form>
        {!orders.ok ? (
          <LoadError code={orders.code} locale={locale} retry="/stringing" />
        ) : orders.data.items.length === 0 ? (
          <Empty title={en ? 'No stringing orders' : '没有穿线订单'} />
        ) : (
          <ul className="rows top">
            {orders.data.items.map((order) => {
              const state = labelOf(STRINGING_STATUS, order.status, locale);
              return (
                <li key={order.id}>
                  <div>
                    <b>{order.racketDescription}</b> <span className={`tag ${state.tone}`}>{state.text}</span> <span className="num">{formatFen(order.totalFen)}</span>
                    {order.refundPendingFen > 0 ? <span className="tag a">{(en ? 'Refund pending ' : '退款处理中 ') + formatFen(order.refundPendingFen)}</span> : null}
                    {order.refundedFen > 0 ? <span className="tag">{(en ? 'Refunded ' : '已退 ') + formatFen(order.refundedFen)}</span> : null}
                    <div className="sub">
                      {order.locationName} · {order.stringName} · {order.tensionLbs} lbs
                      {order.createdAt ? ` · ${formatShanghai(order.createdAt)}` : ''} · <code>{order.id}</code>
                    </div>
                    {stringingCancellable(order.status) ? (
                      <details className="op">
                        <summary>{en ? 'Cancel and refund' : '取消并退款'}</summary>
                        <ActionForm id="stringingCancel" locale={locale} context={{ id: order.id, name: order.racketDescription, totalFen: String(order.totalFen) }} />
                      </details>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {orders.ok && orders.data.nextCursor ? (
          <p className="more">
            <a className="btn o sm" href={`/stringing?${query({ tenantId, status, cursor: orders.data.nextCursor })}`}>
              {en ? 'Next page' : '下一页'}
            </a>
          </p>
        ) : null}
      </section>
    </>
  );
}
