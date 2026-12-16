import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { formatShanghai } from '@/lib/format';
import { openSection } from '@/lib/section-gate';
import { MERCHANT_STATUSES, oneOf, STATUS_LABELS, type OnboardingList } from '@/lib/views';

export const dynamic = 'force-dynamic';

export default async function MerchantsPage({ searchParams }: { searchParams: Promise<{ status?: string; cursor?: string }> }) {
  const { locale, en, title, allowed, read } = await openSection('merchants');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const params = await searchParams;
  const status = oneOf(params.status, MERCHANT_STATUSES, 'submitted');
  const query = new URLSearchParams({ status, limit: '20', ...(params.cursor ? { cursor: params.cursor } : {}) });
  const list = await read<OnboardingList>(`/v1/admin/tenants/onboarding?${query}`);
  const href = (s: string) => `/merchants?status=${s}`;
  return (
    <>
      <PageHead title={title} sub={en ? 'Review applications to trade on the platform' : '审核商户入驻申请'} />
      <nav className="tabs" aria-label={en ? 'Status' : '状态'}>
        {MERCHANT_STATUSES.map((s) => (
          <a key={s} href={href(s)} className={s === status ? 'on' : undefined} aria-current={s === status ? 'page' : undefined}>
            {STATUS_LABELS[s]![locale]}
          </a>
        ))}
      </nav>
      <section className="sec">
        {!list.ok ? (
          <LoadError code={list.code} locale={locale} retry={href(status)} />
        ) : list.data.items.length === 0 ? (
          <Empty title={status === 'submitted' ? (en ? 'No applications waiting' : '没有待审核的入驻申请') : en ? 'No merchants with this status' : '没有该状态的商户'} />
        ) : (
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>{en ? 'Merchant' : '商户'}</th>
                  <th>{en ? 'Status' : '状态'}</th>
                  <th>{en ? 'Submitted (Shanghai)' : '提交时间（上海）'}</th>
                  <th>
                    <span className="sr-only">{en ? 'Open' : '查看'}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((item) => (
                  <tr key={item.tenantId}>
                    <td>
                      <b>{item.displayName}</b>
                      <div className="sub">
                        <code>{item.tenantId}</code>
                      </div>
                    </td>
                    <td>
                      <span className={`tag ${STATUS_LABELS[item.status]?.tone ?? ''}`}>{STATUS_LABELS[item.status]?.[locale] ?? item.status}</span>
                    </td>
                    <td className="num">{item.submittedAt ? formatShanghai(item.submittedAt) : '—'}</td>
                    <td>
                      <a className="btn o sm" href={`/merchants/${item.tenantId}`}>
                        {item.status === 'submitted' ? (en ? 'Review' : '审核') : en ? 'View' : '查看'}
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.ok && list.data.nextCursor ? (
          <p className="more">
            <a className="btn o sm" href={`${href(status)}&cursor=${encodeURIComponent(list.data.nextCursor)}`}>
              {en ? 'Next page' : '下一页'}
            </a>
          </p>
        ) : null}
      </section>
    </>
  );
}
