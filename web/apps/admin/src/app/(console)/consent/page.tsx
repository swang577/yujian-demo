import { ActionForm } from '@/components/action-form';
import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { formatShanghai } from '@/lib/format';
import { openSection } from '@/lib/section-gate';
import type { ConsentDocuments, ConsentVersion } from '@/lib/views';

export const dynamic = 'force-dynamic';

export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ doc?: string; v?: string }> }) {
  const { locale, en, title, allowed, read } = await openSection('consent');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const list = await read<ConsentDocuments>('/v1/consent/documents/current');
  const { doc, v } = await searchParams;
  const viewing =
    doc && v
      ? await read<ConsentVersion>(`/v1/consent/documents/${encodeURIComponent(doc)}/versions/${encodeURIComponent(v)}?locale=${en ? 'en' : 'zh'}`)
      : null;
  return (
    <>
      <PageHead title={title} sub={en ? 'Agreements every app shows to its users' : '所有应用向用户展示的协议'} />
      <section className="sec" aria-labelledby="current-h">
        <div className="sh">
          <h2 id="current-h">{en ? 'Current versions' : '当前版本'}</h2>
        </div>
        {!list.ok ? (
          <LoadError code={list.code} locale={locale} retry="/consent" />
        ) : list.data.documents.length === 0 ? (
          <Empty title={en ? 'No documents published yet' : '还没有发布任何协议'}>{en ? 'Publish the first version below.' : '可在下方发布首个版本。'}</Empty>
        ) : (
          <ul className="rows">
            {list.data.documents.map((d) => (
              <li key={d.documentId}>
                <div>
                  <code>{d.documentId}</code> <span className="num">{d.version}</span>
                  <div className="sub">
                    {en ? 'Effective ' : '生效 '}
                    <span className="num">{formatShanghai(d.effectiveAt)}</span>
                  </div>
                </div>
                {d.materialChange ? <span className="tag a">{en ? 'Material change' : '重大变更'}</span> : null}
                <a className="btn o sm" href={`/consent?doc=${d.documentId}&v=${d.version}`}>
                  {en ? 'Read' : '查看'}
                </a>
              </li>
            ))}
          </ul>
        )}
        {viewing ? (
          viewing.ok ? (
            <article className="doc">
              <h3>{viewing.data.title}</h3>
              <pre>{viewing.data.bodyMd}</pre>
            </article>
          ) : (
            <LoadError code={viewing.code} locale={locale} retry="/consent" />
          )
        ) : null}
      </section>
      <section className="sec" aria-labelledby="publish-h">
        <div className="sh">
          <h2 id="publish-h">{en ? 'Publish a version' : '发布新版本'}</h2>
        </div>
        <p className="notice notice-warn">
          {en ? 'Publishing is permanent and visible to every app. The backend keeps no drafts, so write elsewhere and paste here.' : '发布后立即对所有应用生效且无法撤回。后端不保存草稿，请在别处定稿后粘贴。'}
        </p>
        <ActionForm
          id="consent"
          locale={locale}
          context={list.ok ? Object.fromEntries(list.data.documents.map((d) => [d.documentId, d.version])) : {}}
        />
      </section>
    </>
  );
}
