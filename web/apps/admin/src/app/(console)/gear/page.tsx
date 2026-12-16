import { isModuleEnabled } from '@aiyundong/module-sdk';
import { ActionForm } from '@/components/action-form';
import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { formatFen } from '@/lib/money';
import type { FormId } from '@/lib/forms';
import { openSection } from '@/lib/section-gate';
import type { GearSearchList, RadarDimensions, SportList } from '@/lib/views';

export const dynamic = 'force-dynamic';

export default async function GearPage({ searchParams }: { searchParams: Promise<{ sport?: string }> }) {
  const { locale, en, title, allowed, capabilities, read } = await openSection('gear');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const sports = await read<SportList>('/v1/sports');
  const open = sports.ok ? sports.data.items.filter((s) => s.open) : [];
  const { sport: wanted } = await searchParams;
  const sportId = open.find((s) => s.id === wanted)?.id ?? open.find((s) => s.id === 'badminton')?.id ?? open[0]?.id ?? 'badminton';
  const searchOn = isModuleEnabled('gear-search', capabilities);
  const ratingsOn = isModuleEnabled('gear-ratings', capabilities);
  const advisorOn = isModuleEnabled('ai-advisor', capabilities);
  const dimensions = ratingsOn ? await read<RadarDimensions>(`/v1/gear-ratings/dimensions?sportId=${encodeURIComponent(sportId)}&family=racket`) : null;
  const published = searchOn ? await read<GearSearchList>(`/v1/gear-search/products?sportId=${encodeURIComponent(sportId)}&limit=20`) : null;

  const groups: Array<{ heading: string; forms: Array<[FormId, string]> }> = [
    {
      heading: en ? 'Catalogue' : '装备目录',
      forms: [
        ['gearBrand', en ? 'New brand' : '新建品牌'],
        ['gearCategory', en ? 'New category' : '新建品类'],
        ['gearSchemaDraft', en ? 'Spec schema draft' : '规格字段草稿'],
        ['gearSchemaUpdate', en ? 'Update schema draft' : '修改字段草稿'],
        ['gearSchemaPublish', en ? 'Publish spec schema' : '发布规格字段'],
        ['gearProduct', en ? 'New draft product' : '新建产品草稿'],
        ['gearProductPatch', en ? 'Edit product' : '修改产品'],
        ['gearProductPublish', en ? 'Publish product' : '发布产品'],
      ],
    },
    ...(ratingsOn
      ? [{ heading: en ? 'Radar ratings' : '雷达评分', forms: [['gearScores', en ? 'Score draft' : '评分草稿'], ['gearScoresPublish', en ? 'Publish scores' : '发布评分']] as Array<[FormId, string]> }]
      : []),
    {
      heading: en ? 'Maintenance' : '维护',
      forms: [['gearImportDemo', en ? 'Demo data' : '演示数据'], ...(searchOn ? ([['gearReindex', en ? 'Search index' : '搜索索引']] as Array<[FormId, string]>) : []), ...(advisorOn ? ([['advisorReindex', en ? 'AI advisor index' : 'AI 顾问索引']] as Array<[FormId, string]>) : [])],
    },
  ];

  return (
    <>
      <PageHead title={title} sub={en ? 'Catalogue, radar ratings and search' : '装备目录、雷达评分与搜索'} />
      <nav className="tabs" aria-label={en ? 'Sport' : '项目'}>
        {open.map((s) => (
          <a key={s.id} href={`/gear?sport=${s.id}`} className={s.id === sportId ? 'on' : undefined} aria-current={s.id === sportId ? 'page' : undefined}>
            {en ? s.nameEn : s.nameZh}
          </a>
        ))}
      </nav>
      {published ? (
        <section className="sec" aria-labelledby="published-h">
          <div className="sh">
            <h2 id="published-h">{en ? 'Published products' : '已发布产品'}</h2>
          </div>
          {!published.ok ? (
            <LoadError code={published.code} locale={locale} retry={`/gear?sport=${sportId}`} />
          ) : published.data.items.length === 0 ? (
            <Empty title={en ? 'Nothing published for this sport' : '该项目还没有已发布的装备'} />
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>{en ? 'Product' : '产品'}</th>
                    <th>{en ? 'ID' : '编号'}</th>
                    <th>{en ? 'Price from' : '起售价'}</th>
                  </tr>
                </thead>
                <tbody>
                  {published.data.items.map((item) => {
                    const id = String(item.id ?? item.productId ?? '');
                    const price = item.minPriceFen ?? item.msrpFen;
                    return (
                      <tr key={id}>
                        <td>{String((en ? item.nameEn : item.nameZh) ?? item.slug ?? '')}</td>
                        <td>
                          <code>{id}</code>
                        </td>
                        <td className="num">{typeof price === 'number' ? formatFen(price) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
      <p className="notice notice-info">
        {en
          ? 'The backend gives admins no list of brands, categories or drafts. Keep the ID shown after each step for the next one.'
          : '后端未向管理员提供品牌、品类和草稿列表。请记下每一步返回的编号，供下一步使用。'}
      </p>
      {groups.map((group) => (
        <section className="sec" key={group.heading} aria-label={group.heading}>
          <div className="sh">
            <h2>{group.heading}</h2>
          </div>
          {dimensions?.ok && group.forms.some(([id]) => id === 'gearScores') ? (
            <p className="chiprow">
              <span className="sub">{en ? 'Score keys for rackets:' : '球拍评分维度：'}</span>
              {dimensions.data.keys.map((key, i) => (
                <span className="tag" key={key}>
                  <code>{key}</code> {dimensions.data.labels[i]}
                </span>
              ))}
            </p>
          ) : null}
          {group.forms.map(([id, label]) => (
            <details className="op" key={`${id}-${sportId}`}>
              <summary>{label}</summary>
              <ActionForm id={id} locale={locale} context={{ sportId }} />
            </details>
          ))}
        </section>
      ))}
    </>
  );
}
