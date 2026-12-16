import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { IconSearch } from '@/components/icons';
import { getI18n } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { yuan } from '@/modules/booking/lib/logic';
import { isListings, type ShopListing } from '../lib/types';
import './storefront.css';

export function ProductArt({ category, name, en }: { category: string; name: string; en: boolean }) {
  const key = category === 'accessory' && /包|bag/i.test(name) ? 'bag' : category;
  const photo = ['shoe','shuttle','racket','jacket','glove','bag'].includes(key) ? key : 'other';
  return <div className={`goods-art art-${photo}`} aria-hidden="true">
    {photo !== 'other' && <span>{en ? 'Illustration' : '品类示意图'}</span>}
  </div>;
}

export function ProductGrid({ items, en }: { items: ShopListing[]; en: boolean }) {
  // Keep different categories visible on the first row while preserving cursor pages.
  const seen = new Set<string>();
  const first: ShopListing[] = [];
  const rest: ShopListing[] = [];
  for (const item of items) {
    (seen.has(item.categoryCode) ? rest : first).push(item);
    seen.add(item.categoryCode);
  }
  return <div className="goods-grid">{[...first, ...rest].map(item => (
    <Link className="goods-card" key={item.id} href={`/mall/${item.productId}`}>
      <ProductArt category={item.categoryCode} name={item.nameZh} en={en} />
      <small>{en ? item.brandNameEn : item.brandNameZh}</small>
      <b>{en ? item.nameEn : item.nameZh} {item.sizeLabel}</b>
      <div><strong>{yuan(item.priceFen)}</strong>
        {item.priceFen < item.msrpFen && <del>{yuan(item.msrpFen)}</del>}
        <span>{item.inStock ? (en ? 'In stock' : '有货') : (en ? 'Sold out' : '售罄')}</span>
      </div>
    </Link>
  ))}</div>;
}

export async function Storefront({ sports, sport, q, cursor }: { sports: [string, string][]; sport: string | null; q: string; cursor?: string }) {
  const { locale, t } = await getI18n();
  const en = locale === 'en';
  const params = new URLSearchParams({ limit: '24' });
  if (sport) params.set('sportId', sport);
  if (q) params.set('q', q);
  if (cursor) params.set('cursor', cursor);
  const result = await serverGet(`shop/listings?${params}`, isListings, { auth: false });
  function href(tab: string, next?: string) {
    const p = new URLSearchParams();
    if (tab) p.set('sport', tab);
    if (q) p.set('q', q);
    if (next) p.set('cursor', next);
    return p.size ? '/mall?' + p : '/mall';
  }
  return <div className="hy-width shop-page">
    <div className="shop-heading">
      <h1>{en ? 'Gear shop' : '装备商城'}</h1>
      <Link href="/mall/orders">{t('store.orders')}</Link>
      <Link href="/mall/cart">{t('store.cart')} ↗</Link>
    </div>
    <div className="shop-tools">
      <nav aria-label={en ? 'Filter by sport' : '按运动筛选'}>
        {[['',en?'All gear':'全部装备'],...sports].map(([id,label])=>
          <Link key={id} href={href(id)} aria-current={(sport ?? '')===id ? 'page':undefined}>{label}</Link>)}
      </nav>
      <form action="/mall" role="search" className="hy-search">
        {sport && <input type="hidden" name="sport" value={sport}/>}
        <IconSearch size={18}/>
        <input type="search" name="q" maxLength={80} key={q} defaultValue={q} aria-label={t('svc.mall.search')} placeholder={en?'Product, brand or SKU':'搜索商品、品牌或货号'}/>
        <button>{en?'Search':'搜索'}</button>
      </form>
    </div>
    <div className="shop-links">
      <span>{process.env.APP_ENV === 'local' ? (en?'Local demo · Sample stock and prices':'本地演示 · 示例库存与价格') : (en?'Illustrations by category':'图片为品类示意图')}</span>
      <Link href="/stringing">{t('store.str.title')} ↗</Link>
      <Link href={`/mall?view=catalog${sport?'&sport='+encodeURIComponent(sport):''}`}>{en?'Full gear catalog':'全部装备图鉴'} ↗</Link>
    </div>
    {!result.ok ? <ServerError error={result.error}/> : result.data.items.length ? <>
      <ProductGrid items={result.data.items} en={en}/>
      {result.data.nextCursor && <Link className="btn o" href={href(sport ?? '',result.data.nextCursor)}>{t('svc.mall.more')}</Link>}
    </> : <p>{t('svc.mall.empty')} <Link href="/mall">{en?'Reset filters':'清除筛选'}</Link></p>}
  </div>;
}
