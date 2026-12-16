import { loadCapabilities } from '@/lib/data';
import { moduleOn } from '@/modules/register';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sportName } from '@/components/svc-cards';
import { SvcCompareButton } from '@/components/svc-compare-button';
import { SvcRadar } from '@/components/svc-radar';
import { ProductArt } from '@/modules/shop/components/storefront';
import { isListings, isPickupPoints, isPickupStock } from '@/modules/shop/lib/types';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { ShopOffers } from '@/modules/shop/components/offers';
import { loadViewer, openGet } from '@/lib/svc-data';
import { listUnder, productPrice, radarAxes, type Product, type Radar, type Review, type ReviewSummary } from '@/lib/svc-types';
import { AddToLocker } from '@/components/p4-gear-add';
import { CommPost } from '@/components/comm-post';
import { CommComposer } from '@/components/comm-composer';
import { ReviewRows } from '@/components/svc-review-list';
import { SvcReviewForm } from '@/components/svc-reviews';
import type { Post } from '@/lib/comm-types';
import { yuan } from '@/modules/booking/lib/logic';
import { isUuid } from '@/lib/uuid';
import '@/components/svc.css';

export const generateMetadata = pageTitle('svc.mall.title');

/** Dimensions are keyed by the category's family, which only the (signed-in) category list names. */
async function loadDimensions(sportId: string, categoryCode: string): Promise<string[]> {
  const categories = await serverGet(`gear-catalog/categories?sportId=${encodeURIComponent(sportId)}`, listUnder<'items', { code: string; family: string | null }>('items'));
  const family = categories.ok ? categories.data.items.find((c) => c.code === categoryCode)?.family : null;
  if (!family) return [];
  const dims = await serverGet<{ labels: string[] }>(`gear-ratings/dimensions?sportId=${encodeURIComponent(sportId)}&family=${encodeURIComponent(family)}`, undefined, { auth: false });
  return dims.ok && Array.isArray(dims.data.labels) ? dims.data.labels : [];
}

export default async function ProductPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  if (!isUuid(productId)) notFound();
  const { t, locale } = await getI18n();
  const path = `/mall/${productId}`;
  const [viewer, caps] = await Promise.all([loadViewer(path), loadCapabilities()]);
  const en = locale === 'en';
  const shopOn = moduleOn(caps,'shop');
  const offers = shopOn ? await serverGet(`shop/listings?productId=${productId}&limit=30`, isListings, {auth:false}) : null;
  const sale = offers?.ok ? offers.data.items[0] : null;
  const [points, availability] = sale && offers?.ok
    ? await Promise.all([
        serverGet('shop/pickup-points', isPickupPoints, {auth:false}),
        Promise.all(offers.data.items.filter(item => item.inStock).map(item =>
          serverGet(`shop/listings/${item.id}`, isPickupStock, {auth:false}))),
      ])
    : [null, []];
  const pickup = points?.ok && availability.every(r => r.ok)
    ? points.data.items.filter(point => availability.some(r => r.ok && r.data.pickupLocationIds.includes(point.id)))
    : null;
  const pickupInfo = sale && <div className="shop-pickup">
    <b>{t('store.method.pickup')}</b>
    {pickup === null ? <p>{t('store.unavailable')}</p> : pickup.length === 0 ?
      <p>{en ? 'No pickup stock at the moment.' : '暂无可自提库存'}</p> :
      <>{pickup.map(point => <p key={point.id}>{point.name} · {point.addressLine}</p>)}
        <small>{en ? 'Availability depends on the selected variant and quantity at checkout.' : '以结算时所选规格与数量的库存为准。'}</small></>}
  </div>;
  if (!viewer.signedIn && sale) {
    return <div className="wrap page-end">
      <div className="crumb"><Link href="/mall">← {t('svc.mall.title')}</Link></div>
      <section className="shop-item">
        <ProductArt category={sale.categoryCode} name={sale.nameZh} en={en}/>
        <div>
          <b>{en ? sale.brandNameEn : sale.brandNameZh}</b>
          <h1>{en ? sale.nameEn : sale.nameZh}</h1>
          <p>{en ? sale.summaryEn : sale.summaryZh}</p>
          {offers?.ok && offers.data.items.map(item=><p key={item.id}>
            {item.sizeLabel || item.sku} · <strong>{yuan(item.priceFen)}</strong> · {item.inStock ? (en?'In stock':'有货') : t('store.soldOut')}
          </p>)}
          <Link className="btn" href={`/login?next=${encodeURIComponent(path)}`}>{en?'Sign in to shop':'登录后购买'}</Link>
          {pickupInfo}
        </div>
      </section>
    </div>;
  }
  if (!viewer.signedIn) {
    return (
      <div className="wrap">
        <section className="sec" style={{ textAlign: 'center', marginTop: 20 }}>
          <h1 style={{ fontSize: 17 }}>{t('svc.item.loginTitle')}</h1>
          <Link href={`/login?next=${encodeURIComponent(path)}`} className="btn sm">{t('auth.login')}</Link>
        </section>
      </div>
    );
  }
  const [read, radar, reviews, summary, related] = await Promise.all([
    serverGet<Product>(`gear-catalog/products/${productId}`),
    serverGet<Radar>(`gear-ratings/products/${productId}/radar`, undefined, { auth: false }),
    openGet(`reviews/targets/gear_product/${productId}?sort=recent&limit=10`, listUnder<'items', Review>('items')),
    serverGet<ReviewSummary>(`reviews/targets/gear_product/${productId}/summary`, undefined, { auth: false }),
    openGet(`community/posts?linkTargetType=gear_product&linkTargetId=${productId}&limit=5`, listUnder<'items', Post>('items')),
  ]);
  if (!read.ok) {
    if (read.status === 404) notFound();
    return <div className="wrap"><ServerError error={read.error} /></div>;
  }
  const product = read.data;
  const name = locale === 'en' ? product.nameEn : product.nameZh;
  const brand = locale === 'en' ? product.brand.nameEn : product.brand.nameZh;
  const description = (en && sale?.summaryEn) || product.summaryZh;
  const price = sale?.priceFen ?? productPrice(product);
  const sizes = [...new Set((product.variants ?? []).map((v) => v.sizeLabel).filter((s): s is string => Boolean(s)))];
  const axes = radar.ok ? radarAxes(radar.data) : [];
  // Without published scores, the rating dimensions still say what will be compared.
  const dims =
    axes.length >= 3
      ? null
      : await loadDimensions(product.sportId, product.categoryCode);

  return (
    <div className="wrap page-end">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href={`/mall?sport=${product.sportId}`}>{t('svc.mall.title')}</Link> / {name}
      </div>
      <div className="shop-item">
        <ProductArt category={product.categoryCode} name={product.nameZh} en={en}/>
        <div>
          <div className="meta">{[brand, sportName(t, product.sportId)].join(' · ')}</div>
          <h1>{name}</h1>
          <div className="price num">{price === null ? t('svc.mall.noPrice') : yuan(price)}</div>
          {description && <p>{description}</p>}
          {sizes.length > 0 ? (
            <div className="opt">
              {sizes.map((s) => (
                <span key={s} className="tag" style={{ marginRight: 8, background: 'var(--tile)' }}>{s}</span>
              ))}
            </div>
          ) : null}
          <div className="svc-acts">
            {viewer.activeMemberId ? <AddToLocker product={{ id: product.id, sportId: product.sportId, name }} members={viewer.members} activeMemberId={viewer.activeMemberId} sizes={sizes} /> : null}
            <SvcCompareButton productId={product.id} />
          </div>
          {offers && <ShopOffers result={offers} />}
          {pickupInfo}
        </div>
      </div>
      <div className="two">
        <section className="sec">
          <h2>{t('svc.item.radar')}</h2>
          {axes.length >= 3 ? (
            <SvcRadar series={[{ name, axes }]} label={t('svc.item.radar')} />
          ) : (
            <p className="meta">{dims?.length ? t('p4.gear.dims', { labels: dims.join(' / ') }) : t('svc.item.noRadar')}</p>
          )}
        </section>
        <section className="sec tw">
          <h2>{t('svc.item.params')}</h2>
          {(product.specs ?? []).length > 0 ? (
            <table>
              <tbody>
                {(product.specs ?? []).map((s) => (
                  <tr key={s.key}>
                    <th scope="row">{s.key}</th>
                    <td>{s.displayZh ?? String(s.value ?? '')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="meta">{t('svc.item.noParams')}</p>
          )}
        </section>
      </div>
      <section className="sec">
        <div className="svc-flex">
          <h2>{t('svc.item.reviews')}</h2>
          <SvcReviewForm targetType="gear_product" targetId={productId} sportId={product.sportId} signedIn={viewer.signedIn} path={path} />
        </div>
        {summary.ok && summary.data.count > 0 ? <p className="meta">{t('svc.review.summary', { avg: summary.data.averageRating ?? 0, n: summary.data.count })}</p> : null}
        {reviews.ok ? (
          <ReviewRows items={reviews.data.items} t={t} locale={locale} viewerId={viewer.accountId} target={{ type: 'gear_product', id: productId, sportId: product.sportId, path }} />
        ) : (
          <ServerError error={reviews.error} />
        )}
      </section>
      <section className="sec">
        <div className="svc-flex">
          <h2>{t('p4.gear.posts')}</h2>
          <CommComposer signedIn={viewer.signedIn} sportId={product.sportId} link={{ type: 'gear_product', id: productId }} path={path} />
        </div>
        {related.ok && related.data.items.length > 0 ? (
          related.data.items.map((p) => <CommPost key={p.id} post={p} viewerId={viewer.accountId} />)
        ) : (
          <p className="meta">{t('p4.gear.posts.none')}</p>
        )}
      </section>
    </div>
  );
}
