import { ActionForm } from '@/components/action-form';
import { Empty, LoadError, NoAccess, PageHead, Tabs } from '@/components/page-parts';
import { RefundPanel } from '@/components/refund-panel';
import { formatShanghai } from '@/lib/format';
import { formatFen } from '@/lib/money';
import { REFUND_FILTERS, REFUND_STATUS, filterOf, labelOf, query, type AdminRefund } from '@/lib/ops';
import { openSection } from '@/lib/section-gate';

export const dynamic = 'force-dynamic';

export default async function RefundsPage({ searchParams }: { searchParams: Promise<{ status?: string; alerted?: string; cursor?: string }> }) {
  const { locale, en, title, allowed, read } = await openSection('refunds');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const params = await searchParams;
  const status = filterOf(params.status, REFUND_FILTERS);
  const alerted = params.alerted === 'true' ? 'true' : undefined;
  const list = await read<{ items: AdminRefund[]; nextCursor: string | null }>(`/v1/admin/refunds?${query({ status, alerted, cursor: params.cursor, limit: 30 })}`);
  const names = { pending: en ? 'Not yet with the buyer' : '未到账', failed: en ? 'Failed' : '失败', succeeded: en ? 'Settled' : '已到账', all: en ? 'All' : '全部' };
  const href = (extra: Record<string, string | undefined>) => `/refunds?${query({ status, alerted, ...extra })}`;
  return (
    <>
      <PageHead title={title} sub={en ? 'Return money for a paid order, and follow it until it arrives' : '发起退款，并跟踪到款项到账'} />
      <section className="sec" aria-labelledby="refund-h">
        <div className="sh">
          <h2 id="refund-h">{en ? 'New refund' : '发起退款'}</h2>
        </div>
        <RefundPanel locale={locale} />
      </section>
      <section className="sec" aria-labelledby="list-h">
        <div className="sh">
          <h2 id="list-h">{en ? 'Refunds' : '退款记录'}</h2>
          <a href={href({ alerted: alerted ? undefined : 'true' })}>
            {alerted ? (en ? 'Show all, not only alerted' : '显示全部（不限告警）') : en ? 'Only alerted (stuck)' : '只看告警（长时间未完成）'}
          </a>
        </div>
        <Tabs label={en ? 'Status' : '状态'} current={status} items={REFUND_FILTERS.map((id) => ({ id, text: names[id], href: `/refunds?${query({ status: id, alerted })}` }))} />
        {!list.ok ? (
          <LoadError code={list.code} locale={locale} retry={href({})} />
        ) : list.data.items.length === 0 ? (
          <Empty title={status === 'pending' ? (en ? 'No refund is waiting' : '没有处理中的退款') : en ? 'No refunds here' : '没有符合条件的退款'} />
        ) : (
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>{en ? 'Created (Shanghai)' : '发起时间（上海）'}</th>
                  <th>{en ? 'Order' : '订单'}</th>
                  <th>{en ? 'Amount' : '金额'}</th>
                  <th>{en ? 'Status' : '状态'}</th>
                  <th>{en ? 'Sending' : '发送情况'}</th>
                  <th>{en ? 'Action' : '操作'}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((row) => {
                  const state = labelOf(REFUND_STATUS, row.status, locale);
                  return (
                    <tr key={row.id}>
                      <td className="num">{formatShanghai(row.createdAt)}</td>
                      <td>
                        {row.orderNo}
                        <div className="sub">
                          <code>{row.orderId}</code>
                          <div>
                            {row.lineTypes.join(', ')} · {row.source}
                          </div>
                        </div>
                      </td>
                      <td className="num">{formatFen(row.amountFen)}</td>
                      <td>
                        <span className={`tag ${state.tone}`}>{state.text}</span>
                        {row.alerted ? <span className="tag r">{en ? 'Alerted' : '已告警'}</span> : null}
                      </td>
                      <td className="sub">
                        {en ? `Attempts ${row.attempts}` : `尝试 ${row.attempts} 次`}
                        {row.lastError ? <div>{row.lastError}</div> : null}
                        {row.status === 'pending' && row.nextAttemptAt ? <div>{(en ? 'Next ' : '下次 ') + formatShanghai(row.nextAttemptAt)}</div> : null}
                      </td>
                      <td>
                        {row.status === 'pending' ? <ActionForm key={row.id} id="refundRetry" locale={locale} context={{ id: row.id, orderNo: row.orderNo, amount: formatFen(row.amountFen) }} /> : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {list.ok && (params.cursor || list.data.nextCursor) ? (
          <p className="more">
            {params.cursor ? (
              <a className="btn o sm" href={href({})}>
                {en ? 'First page' : '回到第一页'}
              </a>
            ) : null}{' '}
            {list.data.nextCursor ? (
              <a className="btn o sm" href={href({ cursor: list.data.nextCursor })}>
                {en ? 'Next page' : '下一页'}
              </a>
            ) : null}
          </p>
        ) : null}
      </section>
    </>
  );
}
