'use client';

import { useState } from 'react';
import { Dialog } from '@/components/dialog';
import { ErrorNotice } from '@/components/error-notice';
import { LoadState } from '@/components/load-state';
import { bff } from '@/lib/bff-client';
import { common, type Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatFen } from '@/lib/money';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';

type Named = { nameZh: string; nameEn: string };
type Sport = Named & { id: string; open: boolean };
type Category = Named & { code: string };
type Brand = Named & { slug: string };
type Variant = { id: string; sku: string; sizeLabel: string | null; handedness: string | null; msrpFen: number | null };
export type Product = Named & {
  id: string;
  brand: Brand;
  categoryCode: string;
  summaryZh: string | null;
  summaryEn: string | null;
  variants: Variant[];
  specs: Array<{ key: string; value: unknown; displayZh: string | null }>;
};
type Hit = { productId: string; nameZh: string; brandNameZh: string; categoryCode: string; priceFen: number | null };
type Radar = { scores: Array<{ key: string; labelZh: string; score: number }> };

const query = (o: Record<string, string>) =>
  Object.entries(o)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');

export const gearApi = {
  sports: () => bff<{ items: Sport[] }>('GET', 'sports'),
  categories: (sportId: string) => bff<{ items: Category[] }>('GET', `gear-catalog/categories?${query({ sportId })}`),
  brands: () => bff<{ items: Brand[] }>('GET', 'gear-catalog/brands'),
  products: (o: { sportId: string; categoryCode: string; brandSlug: string; cursor?: string }) =>
    bff<{ items: Product[]; nextCursor: string | null }>('GET', `gear-catalog/products?${query({ ...o, cursor: o.cursor ?? '' })}`),
  search: (o: { q: string; sportId: string; categoryCode: string }) => bff<{ items: Hit[] }>('GET', `gear-search/products?${query(o)}`),
  product: (id: string) => bff<Product>('GET', `gear-catalog/products/${id}`),
  radar: (id: string) => bff<Radar>('GET', `gear-ratings/products/${id}/radar`),
  related: (id: string) => bff<{ items: Array<{ id: string; title: string | null; body: string }> }>('GET', `community/posts?${query({ linkTargetType: 'gear_product', linkTargetId: id })}`),
  dimensions: (sportId: string, family: string) => bff<{ labels: string[] }>('GET', `gear-ratings/dimensions?${query({ sportId, family })}`),
};

/** Read-only view of the platform's gear catalogue; only the platform can change it. */
export function GearView({ locale, api = gearApi }: { locale: Locale; api?: typeof gearApi }) {
  const L = pick(locale);
  const c = common(locale);
  const name = (x: Named) => (locale === 'en' ? x.nameEn || x.nameZh : x.nameZh);
  const [sport, setSport] = useState('badminton');
  const [category, setCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const sports = useLoad('sports', api.sports);
  const categories = useLoad(`cat|${sport}`, () => api.categories(sport));
  const brands = useLoad('brands', api.brands);
  const list = useLoad(q ? null : `list|${sport}|${category}|${brand}`, () => api.products({ sportId: sport, categoryCode: category, brandSlug: brand }));
  const found = useLoad(q ? `find|${q}|${sport}|${category}` : null, () => api.search({ q, sportId: sport, categoryCode: category }));
  const more = useAction();
  const family = (categories.data?.items as Array<Category & { family?: string | null }> | undefined)?.find((x) => x.code === category)?.family ?? '';
  const dims = useLoad(family ? `dim|${sport}|${family}` : null, () => api.dimensions(sport, family));

  async function loadMore() {
    const cursor = list.data?.nextCursor;
    if (!cursor) return;
    const res = await more.run(cursor, () => api.products({ sportId: sport, categoryCode: category, brandSlug: brand, cursor }));
    if (res) list.setData({ items: [...list.data!.items, ...res.value.items], nextCursor: res.value.nextCursor });
  }

  const cards = q
    ? (found.data?.items ?? []).map((h) => ({ id: h.productId, title: h.nameZh, sub: h.brandNameZh, price: h.priceFen }))
    : (list.data?.items ?? []).map((p) => {
        const prices = p.variants.map((v) => v.msrpFen).filter((v): v is number => typeof v === 'number');
        return { id: p.id, title: name(p), sub: name(p.brand), price: prices.length ? Math.min(...prices) : null };
      });
  const active = q ? found : list;

  return (
    <>
      <div className="filters" role="group" aria-label={L('运动项目', 'Sport')}>
        {(sports.data?.items.filter((s) => s.open) ?? []).map((s) => (
          <button key={s.id} type="button" className="pill" aria-pressed={sport === s.id} onClick={() => { setSport(s.id); setCategory(''); }}>{name(s)}</button>
        ))}
      </div>
      <div className="filters" role="group" aria-label={L('品类', 'Category')}>
        <button type="button" className="pill" aria-pressed={category === ''} onClick={() => setCategory('')}>{L('全部品类', 'All')}</button>
        {(categories.data?.items ?? []).map((x) => (
          <button key={x.code} type="button" className="pill" aria-pressed={category === x.code} onClick={() => setCategory(x.code)}>{name(x)}</button>
        ))}
      </div>
      <form className="panel" onSubmit={(e) => { e.preventDefault(); setQ(text.trim()); }}>
        <div className="field-row">
          <label className="field"><span>{L('搜索装备', 'Search gear')}</span><input type="search" value={text} maxLength={60} onChange={(e) => { setText(e.target.value); if (!e.target.value) setQ(''); }} /></label>
          <label className="field">
            <span>{L('品牌（仅浏览时生效）', 'Brand (browsing only)')}</span>
            <select value={brand} disabled={!!q} onChange={(e) => setBrand(e.target.value)}>
              <option value="">{L('全部品牌', 'All brands')}</option>
              {(brands.data?.items ?? []).map((b) => <option key={b.slug} value={b.slug}>{name(b)}</option>)}
            </select>
          </label>
        </div>
        <button type="submit" className="btn btn-primary">{L('搜索', 'Search')}</button>
      </form>
      {dims.data ? <p className="help-text">{L('本品类评分维度', 'Rating dimensions')}: {dims.data.labels.join(' · ')}</p> : null}
      <LoadState locale={locale} loading={active.loading} error={active.error} onRetry={active.reload} has={!!active.data} />
      {active.data && cards.length === 0 ? (
        <div className="sheet"><div className="empty"><b>{L('没有找到装备', 'No gear found')}</b>{L('装备库由平台维护，目前还没有符合条件的已发布产品。', 'The platform maintains the catalogue; nothing published matches yet.')}</div></div>
      ) : (
        <div className="cards-grid">
          {cards.map((p) => (
            <article key={p.id} className="card">
              <h3>{p.title}</h3>
              <small className="help">{p.sub}</small>
              <p className="num">{p.price != null ? formatFen(p.price) : L('暂无价格', 'No price')}</p>
              <button type="button" className="btn btn-sm" aria-label={`${L('详情', 'Details')}: ${p.title}`} onClick={() => setOpen(p.id)}>{L('详情', 'Details')}</button>
            </article>
          ))}
        </div>
      )}
      {!q && list.data?.nextCursor ? <button type="button" className="btn" disabled={more.busy} onClick={() => void loadMore()}>{L('加载更多', 'Load more')}</button> : null}
      {more.error ? <ErrorNotice error={more.error} locale={locale} /> : null}
      <Dialog open={open !== null} size="lg" title={L('装备详情', 'Gear details')} closeLabel={c.close} onClose={() => setOpen(null)}>
        {open ? <ProductDetail key={open} id={open} locale={locale} api={api} /> : null}
      </Dialog>
    </>
  );
}

function ProductDetail({ id, locale, api }: { id: string; locale: Locale; api: typeof gearApi }) {
  const L = pick(locale);
  const product = useLoad(id, () => api.product(id));
  // unrated products answer 404: that is "no rating", not a failure
  const radar = useLoad(`r|${id}`, () => api.radar(id).catch((e) => ((e as { status?: number }).status === 404 ? { scores: [] } : Promise.reject(e))));
  const posts = useLoad(`p|${id}`, () => api.related(id));
  const p = product.data;
  const max = Math.max(10, ...(radar.data?.scores.map((s) => s.score) ?? []));
  return (
    <>
      <LoadState locale={locale} loading={product.loading} error={product.error} onRetry={product.reload} has={!!p} />
      {p ? (
        <>
          <h3>{p.nameZh}</h3>
          <p className="help-text">{p.brand.nameZh}</p>
          <p className="prose">{(locale === 'en' ? p.summaryEn : p.summaryZh) ?? ''}</p>
          <dl className="kv">
            {p.specs.map((s) => (
              <div key={s.key} style={{ display: 'contents' }}><dt>{s.key}</dt><dd>{s.displayZh ?? String(s.value)}</dd></div>
            ))}
          </dl>
          <div className="step">{L('规格', 'Variants')}</div>
          <ul className="lines">
            {p.variants.map((v) => (
              <li key={v.id}><span>{[v.sizeLabel, v.handedness, v.sku].filter(Boolean).join(' · ')}</span><span className="num">{v.msrpFen != null ? formatFen(v.msrpFen) : '—'}</span></li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="step">{L('性能评分', 'Ratings')}</div>
      <LoadState locale={locale} loading={radar.loading} error={radar.error} onRetry={radar.reload} has={!!radar.data} />
      {radar.data && radar.data.scores.length === 0 ? <p className="help-text">{L('还没有发布评分', 'No published ratings')}</p> : null}
      {radar.data?.scores.map((s) => (
        <label key={s.key} className="field">
          <span>{s.labelZh} <b className="num">{s.score}</b></span>
          <meter min={0} max={max} value={s.score} style={{ width: '100%' }} />
        </label>
      ))}
      {posts.data && posts.data.items.length > 0 ? (
        <>
          <div className="step">{L('相关帖子', 'Related posts')}</div>
          {posts.data.items.map((x) => <p key={x.id} className="prose">{x.title ?? x.body.slice(0, 80)}</p>)}
        </>
      ) : null}
    </>
  );
}
