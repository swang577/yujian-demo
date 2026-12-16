import { ActionForm } from '@/components/action-form';
import { Empty, LoadError, NoAccess, PageHead, Tabs } from '@/components/page-parts';
import { formatShanghai } from '@/lib/format';
import { FEEDBACK_CATEGORY, FEEDBACK_FILTERS, FEEDBACK_STATUS, filterOf, labelOf, query, type Feedback } from '@/lib/ops';
import { openSection } from '@/lib/section-gate';

export const dynamic = 'force-dynamic';

export default async function FeedbackPage({ searchParams }: { searchParams: Promise<{ status?: string; offset?: string }> }) {
  const { locale, en, title, allowed, read } = await openSection('feedback');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const params = await searchParams;
  const status = filterOf(params.status, FEEDBACK_FILTERS);
  const offset = Math.max(0, Number(params.offset) || 0);
  const list = await read<{ items: Feedback[]; nextOffset: number | null }>(`/v1/admin/feedback?${query({ status: status === 'all' ? '' : status, offset: offset || undefined })}`);
  const href = (next: number) => `/feedback?${query({ status, offset: next || undefined })}`;
  return (
    <>
      <PageHead title={title} sub={en ? 'What people sent from inside the app' : '用户在应用内提交的反馈'} />
      <Tabs
        label={en ? 'Status' : '状态'}
        current={status}
        items={FEEDBACK_FILTERS.map((id) => ({ id, href: `/feedback?status=${id}`, text: id === 'all' ? (en ? 'All' : '全部') : labelOf(FEEDBACK_STATUS, id, locale).text }))}
      />
      <section className="sec">
        {!list.ok ? (
          <LoadError code={list.code} locale={locale} retry={href(offset)} />
        ) : list.data.items.length === 0 ? (
          <Empty title={en ? 'Nothing here' : '这里没有反馈'} />
        ) : (
          <ul className="rows top">
            {list.data.items.map((item) => {
              const state = labelOf(FEEDBACK_STATUS, item.status, locale);
              const kind = labelOf(FEEDBACK_CATEGORY, item.category, locale);
              return (
                <li key={item.id}>
                  <div>
                    <span className={`tag ${kind.tone}`}>{kind.text}</span> <span className={`tag ${state.tone}`}>{state.text}</span>
                    <p className="quote">{item.message}</p>
                    <div className="sub">
                      <span className="num">{formatShanghai(item.createdAt)}</span>
                      {item.platform ? ` · ${item.platform}` : ''}
                      {item.appVersion ? ` ${item.appVersion}` : ''} ·{' '}
                      {item.userId ? <code>{item.userId}</code> : en ? 'account deleted' : '账号已注销'}
                    </div>
                    <details className="op">
                      <summary>{en ? 'Change status' : '更改状态'}</summary>
                      <ActionForm key={`${item.id}-${item.status}`} id="feedbackStatus" locale={locale} context={{ id: item.id, status: item.status }} />
                    </details>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {list.ok && (offset > 0 || list.data.nextOffset !== null) ? (
          <p className="more">
            {offset > 0 ? (
              <a className="btn o sm" href={href(0)}>
                {en ? 'First page' : '回到第一页'}
              </a>
            ) : null}{' '}
            {list.data.nextOffset !== null ? (
              <a className="btn o sm" href={href(list.data.nextOffset)}>
                {en ? 'Next page' : '下一页'}
              </a>
            ) : null}
          </p>
        ) : null}
      </section>
    </>
  );
}
