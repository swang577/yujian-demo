import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { AUDIT_LABELS } from '@/lib/dashboard';
import { formatShanghai } from '@/lib/format';
import { openSection } from '@/lib/section-gate';
import { auditQuery, type AuditFilters, type AuditList } from '@/lib/views';

export const dynamic = 'force-dynamic';

export default async function AuditPage({ searchParams }: { searchParams: Promise<Partial<Record<keyof AuditFilters | 'cursor', string>>> }) {
  const { locale, en, title, allowed, read } = await openSection('audit');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const params = await searchParams;
  const pick = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 100) : '');
  const filters: AuditFilters = { action: pick(params.action), actor: pick(params.actor), tenant: pick(params.tenant), from: pick(params.from), to: pick(params.to) };
  const list = await read<AuditList>(`/v1/admin/audit-log?${auditQuery(filters, pick(params.cursor) || undefined)}`);
  const kept = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const fields: Array<[keyof AuditFilters, string, string]> = [
    ['action', en ? 'Action' : '操作', 'text'],
    ['actor', en ? 'Actor ID' : '操作方编号', 'text'],
    ['tenant', en ? 'Target or tenant ID' : '对象或商户编号', 'text'],
    ['from', en ? 'From' : '开始日期', 'date'],
    ['to', en ? 'To' : '结束日期', 'date'],
  ];
  return (
    <>
      <PageHead title={title} sub={en ? 'Append-only record of sensitive actions' : '敏感操作记录，只增不改'} />
      <section className="sec">
        <form className="filters" method="get" action="/audit" role="search">
          {fields.map(([name, label, type]) => (
            <div className="field" key={name}>
              <label htmlFor={`f-${name}`}>{label}</label>
              <input id={`f-${name}`} name={name} type={type} defaultValue={filters[name]} list={name === 'action' ? 'actions' : undefined} />
            </div>
          ))}
          <datalist id="actions">
            {[...Object.keys(AUDIT_LABELS), 'admin.refund_created', 'admin.feature_flag_changed', 'consent.document_published'].map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
          <button type="submit" className="btn sm">
            {en ? 'Filter' : '筛选'}
          </button>
          {kept ? (
            <a className="btn o sm" href="/audit">
              {en ? 'Clear' : '清除'}
            </a>
          ) : null}
        </form>
        {!list.ok ? (
          <LoadError code={list.code} locale={locale} retry={`/audit?${kept}`} />
        ) : list.data.entries.length === 0 ? (
          <Empty title={en ? 'No matching entries' : '没有符合条件的记录'} />
        ) : (
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>{en ? 'Time (Shanghai)' : '时间（上海）'}</th>
                  <th>{en ? 'Action' : '操作'}</th>
                  <th>{en ? 'Actor' : '操作方'}</th>
                  <th>{en ? 'Target' : '对象'}</th>
                  <th>{en ? 'Details' : '详情'}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.entries.map((row) => (
                  <tr key={row.id}>
                    <td className="num">{formatShanghai(row.createdAt)}</td>
                    <td>
                      <code>{row.action}</code>
                      {AUDIT_LABELS[row.action] ? <div className="sub">{AUDIT_LABELS[row.action]![locale]}</div> : null}
                    </td>
                    <td>
                      {row.actorType}
                      <div className="sub">
                        <code>{row.actorId}</code>
                      </div>
                    </td>
                    <td>
                      {row.targetType}
                      <div className="sub">
                        <code>{row.targetId}</code>
                      </div>
                    </td>
                    <td>
                      <details>
                        <summary>{en ? 'Show' : '查看'}</summary>
                        <pre className="json">{JSON.stringify(row.metadata, null, 2)}</pre>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.ok && list.data.nextCursor ? (
          <p className="more">
            <a className="btn o sm" href={`/audit?${new URLSearchParams([...new URLSearchParams(kept), ['cursor', list.data.nextCursor]])}`}>
              {en ? 'Older entries' : '更早的记录'}
            </a>
          </p>
        ) : null}
      </section>
    </>
  );
}
