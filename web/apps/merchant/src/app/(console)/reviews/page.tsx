import { openModulePage } from '@/components/page-gate';
import { readJson, readResult, todayLocal } from '@/lib/backend';
import { pick, shortId } from '@/lib/labels';
import { formatDateLabel, todayShanghai } from '@/lib/shanghai';
import { coachName, type Coach } from '@/modules/coaching/lib/types';
import { readLocations } from '@/modules/scheduling/lib/server';

export const dynamic = 'force-dynamic';

type Summary = { averageRating: number | null; count: number; distribution: Record<string, number> };
type Review = { id: string; authorAccountId: string; rating: number; title: string | null; body: string; verified: boolean; publishedAt: string | null; context?: { levelLabel?: string } };

export default async function ReviewsPage({ searchParams }: { searchParams: Promise<{ target?: string }> }) {
  const page = await openModulePage('reviews');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const L = pick(locale);
  const [locs, coaches, q] = await Promise.all([
    readLocations(venue),
    readJson<{ coaches: Coach[] }>(`/v1/coaching/tenants/${venue.tenantId}/coaches`, venue),
    searchParams,
  ]);
  const targets = [
    ...(locs.data?.locations ?? []).map((l) => ({ key: `venue_location/${l.id}`, name: l.name })),
    ...(coaches?.coaches ?? []).map((c) => ({ key: `coach/${c.id}`, name: coachName(c, locale) })),
  ];
  const active = targets.find((t) => t.key === q.target) ?? targets[0];
  const summaries = await Promise.all(targets.map((t) => readJson<Summary>(`/v1/reviews/targets/${t.key}/summary`, venue)));
  const list = active ? await readResult<{ items: Review[] }>(`/v1/reviews/targets/${active.key}?sort=recent&limit=50`, venue) : null;

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{L('评价', 'Reviews')}</h1>
          <p>{L('场馆和教练收到的已发布评价。', 'Published reviews of your venue and coaches.')}</p>
        </div>
      </div>
      <p className="notice notice-info">{L('评价的审核和删除由平台审核员处理；目前也没有商户回复或申诉接口。如有问题请联系平台。', 'Platform moderators review and remove ratings; there is no merchant reply or appeal API yet. Contact the platform about a problem.')}</p>
      {targets.length === 0 ? (
        <div className="sheet"><div className="empty"><b>{L('没有可评价的对象', 'Nothing to review yet')}</b></div></div>
      ) : (
        <>
          <nav className="tabs" aria-label={L('评价对象', 'Review target')}>
            {targets.map((t, i) => (
              <a key={t.key} href={`/reviews?target=${t.key}`} aria-current={t.key === active?.key ? 'page' : undefined}>
                {t.name} · {summaries[i]?.count ? `${summaries[i]!.averageRating} (${summaries[i]!.count})` : L('暂无', 'none')}
              </a>
            ))}
          </nav>
          <section className="panel">
            {!list?.data ? (
              <div className="empty"><b>{L('评价加载失败', "Couldn't load reviews")}</b>{L('请刷新页面重试。', 'Reload to try again.')}</div>
            ) : list.data.items.length === 0 ? (
              <div className="empty"><b>{L('还没有评价', 'No reviews yet')}</b></div>
            ) : (
              list.data.items.map((r) => (
                <article key={r.id} className="post">
                  <h3><span aria-label={L(`${r.rating} 星`, `${r.rating} stars`)}>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</span> {r.title}</h3>
                  <small className="help">
                    {L('会员', 'Member')} · {shortId(r.authorAccountId)}{r.context?.levelLabel ? ` · ${r.context.levelLabel}` : ''} · {formatDateLabel(r.publishedAt ? todayShanghai(new Date(r.publishedAt)) : todayLocal(), locale, false)}
                    {r.verified ? <span className="chip chip-ok tag">{L('已核实消费', 'Verified')}</span> : null}
                  </small>
                  <p className="prose">{r.body}</p>
                </article>
              ))
            )}
          </section>
        </>
      )}
    </>
  );
}
