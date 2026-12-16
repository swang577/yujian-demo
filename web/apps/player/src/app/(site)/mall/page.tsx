import Link from 'next/link';
import { Art, type ArtName } from '@/components/demo-icons';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import type { DictKey } from '@/lib/i18n';
import { serverGet } from '@/lib/server-fetch';
import type { ApiResult } from '@/lib/api-result';
import { listUnder, productPrice, sportColor, yuan, type Product, type SearchHit } from '@/lib/svc-types';
import { loadCapabilities, loadSports } from '@/lib/data';
import { moduleOn } from '@/modules/register';
import { Storefront, ProductArt } from '@/modules/shop/components/storefront';
import '@/components/svc.css';

export const generateMetadata = pageTitle('svc.mall.title');

/** The demo's category tabs; the value is the catalogue category code sent to search. */
const CATEGORIES = ['all', 'shoe', 'apparel', 'racket', 'protection', 'recovery', 'nutrition', 'smart', 'accessory'] as const;

const QUICK: Array<{ key: string; href: string; icon: ArtName; bg: string }> = [
  { key: 'racket', href: '/soon/racket', icon: 'badminton', bg: '#0B7A5C' },
  { key: 'shuttle', href: '/soon/shuttle', icon: 'swap', bg: '#2A4D7A' },
  { key: 'string', href: '/stringing', icon: 'grid', bg: '#8A5A12' },
  { key: 'trial', href: '/soon/racket', icon: 'check', bg: '#A8342B' },
];

type Query = { view?:string; sport?: string; cat?: string; q?: string; cursor?: string; hand?: string; min?: string; max?: string; brand?: string };
type Brand = { slug: string; nameZh: string };

/** Yuan typed by the viewer to whole fen, or null when empty or not a price. */
function fen(value: string | undefined): string | null {
  return value && /^\d{1,7}(\.\d{1,2})?$/.test(value) ? String(Math.round(Number(value) * 100)) : null;
}

/** Search has no brand filter; the catalogue list does. */
async function loadByBrand(search: string): Promise<ApiResult<{ items: SearchHit[]; nextCursor?: string | null }>> {
  const r = await serverGet(`gear-catalog/products?${search}`, listUnder<'items', Product>('items'));
  if (!r.ok) return r;
  return {
    ok: true,
    status: r.status,
    data: {
      nextCursor: (r.data as { nextCursor?: string | null }).nextCursor,
      items: r.data.items.map((p) => ({ productId: p.id, brandNameZh: p.brand.nameZh, nameZh: p.nameZh, priceFen: productPrice(p), highlight: null, categoryCode: p.categoryCode })),
    },
  };
}

export default async function MallPage({ searchParams }: { searchParams: Promise<Query> }) {
  const { t, locale } = await getI18n();
  const query = await searchParams;
  const [directory, caps] = await Promise.all([loadSports(), loadCapabilities()]);
  const sports: [string, string][] = directory.ok
    ? directory.data.filter(s => s.open).map(s => [s.id, (locale === 'en' && s.nameEn) || s.nameZh])
    : [['badminton', t('nav.badminton')], ['fencing', t('nav.fencing')]];
  const selected = sports.find(([id]) => id === query.sport);
  const sport = selected?.[0] ?? null;
  const sportLabel = selected?.[1] ?? '';
  const cat = CATEGORIES.find((c) => c === query.cat) ?? 'all';
  const q = typeof query.q === 'string' ? query.q.trim().slice(0, 80) : '';
  const shopOn = moduleOn(caps, 'shop');
  if (shopOn && query.view !== 'catalog' && !query.cat && !query.brand && !query.hand && !query.min && !query.max) {
    return <Storefront sports={sports} sport={sport} q={q} cursor={typeof query.cursor === 'string' ? query.cursor : undefined}/>;
  }
  const hand = query.hand === 'left' || query.hand === 'right' ? query.hand : '';
  const [min, max] = [fen(query.min), fen(query.max)];
  const brand = /^[a-z0-9-]{1,60}$/.test(query.brand ?? '') ? query.brand! : '';
  const href = (next: { sport?: string | null; cat?: string; cursor?: string }) => {
    const p = new URLSearchParams({view:'catalog'});
    const s = next.sport === undefined ? sport : next.sport;
    const c = next.cat ?? cat;
    if (s) p.set('sport', s);
    if (c !== 'all') p.set('cat', c);
    if (q) p.set('q', q);
    if (brand) p.set('brand', brand);
    if (hand) p.set('hand', hand);
    if (min !== null) p.set('min', query.min!);
    if (max !== null) p.set('max', query.max!);
    if (next.cursor) p.set('cursor', next.cursor);
    const text = p.toString();
    return text ? `/mall?${text}` : '/mall';
  };
  // The brand list needs a signed-in viewer; without one the filter is simply not offered.
  const brands = await serverGet('gear-catalog/brands', listUnder<'items', Brand>('items'));
  const byBrand = Boolean(brand) && brands.ok;
  const search = new URLSearchParams({ limit: '30' });
  if (sport) search.set('sportId', sport);
  if (cat !== 'all') search.set('categoryCode', cat);
  if (query.cursor) search.set('cursor', query.cursor);
  if (byBrand) search.set('brandSlug', brand);
  else {
    if (q) search.set('q', q);
    if (hand) search.set('handedness', hand);
    if (min !== null) search.set('minPriceFen', min);
    if (max !== null) search.set('maxPriceFen', max);
  }
  const result = byBrand
    ? await loadByBrand(search.toString())
    : await serverGet(`gear-search/products?${search.toString()}`, listUnder<'items', SearchHit>('items'), { auth: false });
  const cursor = result.ok ? (result.data as { nextCursor?: string | null }).nextCursor : null;

  return (
    <div className="wrap">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / {t('svc.mall.title')}
      </div>
      <h1 className="sr-only">{t('svc.mall.title')}</h1>
      <div className="adm" style={{ paddingTop: 8 }}>
        <nav className="side" aria-label={t('svc.sports')}>
          <Link href={href({ sport: null })} className={sport ? undefined : 'on'}>{t('svc.mall.all')}</Link>
          <b>{t('svc.sports')}</b>
          {sports.map(([s, label]) => (
            <Link key={s} href={href({ sport: s })} className={s === sport ? 'on' : undefined}>
              <span className="sdot" style={{ background: sportColor(s) }} />
              {label}
            </Link>
          ))}
        </nav>
        <div>
          {sport ? (
            <div className="fhead" data-photo={sport} style={{ backgroundColor: sportColor(sport) }}>
              <span className="si">
                <Art name={sport === 'fencing' ? 'mask' : sport === 'badminton' ? 'badminton' : 'grid'} />
              </span>
              <div>
                <b>{sportLabel}</b>
                <span>{result.ok ? t('svc.mall.count', { n: result.data.items.length }) : ''}</span>
              </div>
              <Link href={`/sports/${sport}`} className="btn w sm">{t('svc.sportHome', { sport: sportLabel })}</Link>
            </div>
          ) : (
            <div className="sh equipment-head" data-photo="equipment">
              <div>
                <h2>{t('svc.mall.all')}</h2>
                {result.ok ? <p>{t('svc.mall.count', { n: result.data.items.length })}</p> : null}
              </div>
              <Link href="/soon/trade" className="btn o sm">{t('svc.mall.trade')}</Link>
            </div>
          )}
          <p className="svc-acts">
            {shopOn ? (
              <>
                <Link href="/mall" className="btn sm">{t('store.onSale')}</Link>
                <Link href="/mall/cart"  className="btn o sm">{t('store.cart')}</Link>
                <Link href="/mall/orders" className="btn o sm">{t('store.orders')}</Link>
              </>
            ) : null}
            <Link href="/stringing" className="btn o sm">{t('store.str.title')}</Link>
          </p>
          {sport === 'badminton' ? (
            <div className="qk">
              {QUICK.map((item) => (
                <Link key={item.key} href={item.href}>
                  <span className="qi" style={{ background: item.bg }}>
                    <Art name={item.icon} />
                  </span>
                  <b>{t(`svc.mall.qk.${item.key}` as DictKey)}</b>
                  {item.href.startsWith('/soon') ? <span>{t('landing.soon')}</span> : null}
                </Link>
              ))}
            </div>
          ) : null}
          <form className="srch svc-search" action="/mall" role="search">
            <input type="hidden" name="view" value="catalog" />
            {sport ? <input type="hidden" name="sport" value={sport} /> : null}
            {cat !== 'all' ? <input type="hidden" name="cat" value={cat} /> : null}
            <input name="q" defaultValue={q} maxLength={80} aria-label={t('svc.mall.search')} placeholder={t('svc.mall.search')} />
            <button type="submit" className="btn sm">{t('svc.mall.searchBtn')}</button>
          </form>
          <form className="svc-form p4-filters" action="/mall">
            <input type="hidden" name="view" value="catalog" />
            {sport ? <input type="hidden" name="sport" value={sport} /> : null}
            {cat !== 'all' ? <input type="hidden" name="cat" value={cat} /> : null}
            {q ? <input type="hidden" name="q" value={q} /> : null}
            {brands.ok && brands.data.items.length > 0 ? (
              <label>
                {t('p4.mall.brand')}
                <select name="brand" defaultValue={brand}>
                  <option value="">{t('p4.mall.allBrands')}</option>
                  {brands.data.items.map((b) => (
                    <option key={b.slug} value={b.slug}>{b.nameZh}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <label>
              {t('p4.mall.hand')}
              <select name="hand" defaultValue={hand}>
                <option value="">{t('p4.mall.hand.any')}</option>
                <option value="left">{t('p4.mall.hand.left')}</option>
                <option value="right">{t('p4.mall.hand.right')}</option>
              </select>
            </label>
            <label>
              {t('p4.mall.min')}
              <input name="min" inputMode="decimal" pattern="\d{1,7}(\.\d{1,2})?" defaultValue={min === null ? '' : query.min} />
            </label>
            <label>
              {t('p4.mall.max')}
              <input name="max" inputMode="decimal" pattern="\d{1,7}(\.\d{1,2})?" defaultValue={max === null ? '' : query.max} />
            </label>
            <button type="submit" className="btn o sm">{t('p4.mall.filter')}</button>
          </form>
          {byBrand ? <p className="svc-note">{t('p4.mall.brandNote')}</p> : null}
          <nav className="tabs">
            {CATEGORIES.map((c) => (
              <Link key={c} href={href({ cat: c })} className={c === cat ? 'on' : undefined}>{t(`svc.cat.${c}` as DictKey)}</Link>
            ))}
          </nav>
          {!result.ok ? (
            <ServerError error={result.error} />
          ) : result.data.items.length === 0 ? (
            <>
              <p className="tip">{t('svc.mall.empty')}</p>
              <p className="svc-note">{t('svc.mall.emptyHint')}</p>
            </>
          ) : (
            <>
              <div className="grid g4">
                {result.data.items.map((p) => (
                  <Link key={p.productId} href={`/mall/${p.productId}`} className="pc">
                    <ProductArt category={p.categoryCode} name={p.nameZh} en={locale === 'en'} />
                    <div className="bx">
                      <span className="br">{p.brandNameZh}</span>
                      <span className="nm">{p.nameZh}</span>
                      {p.highlight && p.highlight.replace(/<[^>]*>/g, '') !== p.nameZh ? <span className="sp2">{p.highlight.replace(/<[^>]*>/g, '')}</span> : null}
                      <span className="pz">{p.priceFen === null ? t('svc.mall.noPrice') : yuan(p.priceFen)}</span>
                    </div>
                  </Link>
                ))}
              </div>
              {cursor ? (
                <p className="svc-gap">
                  <Link href={href({ cursor })} className="btn o sm">{t('svc.mall.more')}</Link>
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
