import { ActionForm } from '@/components/action-form';
import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { SportOpenButton } from '@/components/sport-open-button';
import { openSection } from '@/lib/section-gate';
import { schemaFields } from '@/lib/sport-schema';
import type { SportList, SportSchema } from '@/lib/views';

export const dynamic = 'force-dynamic';

export default async function SportsPage({ searchParams }: { searchParams: Promise<{ sport?: string }> }) {
  const { locale, en, title, allowed, read } = await openSection('sports');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const list = await read<SportList>('/v1/sports');
  const { sport: wanted } = await searchParams;
  const sport = list.ok ? (list.data.items.find((s) => s.id === wanted) ?? list.data.items[0]) : undefined;
  const schema = sport ? await read<SportSchema>(`/v1/sports/${encodeURIComponent(sport.id)}/schema`) : null;
  const active = schema?.ok ? schema.data : null;
  // A sport without a schema yet answers 404; anything else is a real failure.
  const failed = schema && !schema.ok && schema.status !== 404 ? schema.code : null;
  const name = sport ? (en ? sport.nameEn : sport.nameZh) : '';
  const fields = active ? schemaFields(active.jsonSchema) : [];
  return (
    <>
      <PageHead title={title} sub={en ? 'Which sports are open, and what a profile records' : '管理开放的项目和运动档案字段'} />
      {!list.ok ? (
        <div className="sec">
          <LoadError code={list.code} locale={locale} retry="/sports" />
        </div>
      ) : (
        <>
          <nav className="tabs" aria-label={en ? 'Sport' : '项目'}>
            {list.data.items.map((s) => (
              <a key={s.id} href={`/sports?sport=${s.id}`} className={s.id === sport?.id ? 'on' : undefined} aria-current={s.id === sport?.id ? 'page' : undefined}>
                {en ? s.nameEn : s.nameZh}
                {s.open ? <span className="tag g">{en ? 'Open' : '开放'}</span> : null}
              </a>
            ))}
          </nav>
          {sport ? (
            <>
              <section className="sec" aria-labelledby="sport-h">
                <div className="sh">
                  <h2 id="sport-h">
                    {name} <span className={`tag ${sport.open ? 'g' : ''}`}>{sport.open ? (en ? 'Open' : '已开放') : en ? 'Closed' : '未开放'}</span>
                  </h2>
                  <SportOpenButton sportId={sport.id} name={name} open={sport.open} locale={locale} />
                </div>
                {failed ? (
                  <LoadError code={failed} locale={locale} retry={`/sports?sport=${sport.id}`} />
                ) : fields.length === 0 ? (
                  <Empty title={en ? 'No profile fields yet' : '还没有档案字段'} />
                ) : (
                  <div className="tw">
                    <table>
                      <thead>
                        <tr>
                          <th>{en ? 'Field' : '字段'}</th>
                          <th>{en ? 'Type' : '类型'}</th>
                          <th>{en ? 'Required' : '必填'}</th>
                          <th>{en ? 'Rule' : '取值限制'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fields.map((f) => (
                          <tr key={f.name}>
                            <td>
                              <code>{f.name}</code>
                            </td>
                            <td>{f.type}</td>
                            <td>{f.required ? (en ? 'Yes' : '是') : en ? 'No' : '否'}</td>
                            <td>{f.rule || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
              {failed ? null : (
                <section className="sec" aria-labelledby="schema-h">
                  <div className="sh">
                    <h2 id="schema-h">{en ? 'Schema editor' : '字段编辑'}</h2>
                    <span className="sub">
                      {en ? 'Current version ' : '当前版本 '}
                      <span className="num">{active?.version ?? '—'}</span>
                    </span>
                  </div>
                  <ActionForm
                    key={`${sport.id}-${active?.version ?? 'new'}`}
                    id="sportSchema"
                    locale={locale}
                    context={{
                      sportId: sport.id,
                      current: active?.version ?? '',
                      schema: JSON.stringify(
                        active?.jsonSchema ?? { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties: {}, required: [], additionalProperties: false },
                        null,
                        2,
                      ),
                    }}
                  />
                </section>
              )}
            </>
          ) : null}
        </>
      )}
    </>
  );
}
