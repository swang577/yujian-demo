import Link from 'next/link';
import { SvcCompareClear } from '@/components/svc-compare-button';
import { SvcRadar } from '@/components/svc-radar';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { loadViewer } from '@/lib/svc-data';
import { productPrice, radarAxes, yuan, type Product, type Radar, type RadarAxis } from '@/lib/svc-types';
import { isUuid } from '@/lib/uuid';
import '@/components/svc.css';

export const generateMetadata = pageTitle('svc.compare.title');

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  const { t, locale } = await getI18n();
  const ids = [...new Set(((await searchParams).ids ?? '').split(',').filter(isUuid))].slice(0, 3);
  const viewer = ids.length > 0 ? await loadViewer(`/mall/compare?ids=${ids.join(',')}`) : null;
  const rows: Array<{ product: Product; name: string; axes: RadarAxis[] }> = [];
  if (viewer?.signedIn) {
    const reads = await Promise.all(
      ids.map(async (id) => ({
        product: await serverGet<Product>(`gear-catalog/products/${id}`),
        radar: await serverGet<Radar>(`gear-ratings/products/${id}/radar`, undefined, { auth: false }),
      })),
    );
    for (const r of reads) {
      if (!r.product.ok) continue;
      const product = r.product.data;
      rows.push({ product, name: locale === 'en' ? product.nameEn : product.nameZh, axes: r.radar.ok ? radarAxes(r.radar.data) : [] });
    }
  }
  const scored = rows.filter((r) => r.axes.length >= 3);
  const axes = scored[0]?.axes ?? [];

  return (
    <div className="wrap page-end">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/mall">{t('svc.mall.title')}</Link> / {t('svc.compare.title')}
      </div>
      <div className="sh">
        <div>
          <h1>{t('svc.compare.title')}</h1>
          <p>{t('svc.compare.sub')}</p>
        </div>
        {rows.length > 0 ? <SvcCompareClear /> : null}
      </div>
      {rows.length === 0 ? (
        <section className="sec" style={{ textAlign: 'center' }}>
          <h2>{t('svc.compare.empty')}</h2>
          <p className="meta">{t('svc.compare.emptyHint')}</p>
          <Link href="/mall" className="btn sm">{t('svc.compare.toMall')}</Link>
        </section>
      ) : (
        <div className="two">
          <section className="sec">
            {scored.length > 0 ? <SvcRadar series={scored.map((r) => ({ name: r.name, axes: r.axes }))} label={t('svc.item.radar')} /> : <p className="meta">{t('svc.item.noRadar')}</p>}
          </section>
          <section className="sec tw">
            <table>
              <thead>
                <tr>
                  <th />
                  {rows.map((r) => (
                    <th key={r.product.id} scope="col">
                      <Link href={`/mall/${r.product.id}`}>{r.name}</Link>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">{t('svc.compare.price')}</th>
                  {rows.map((r) => {
                    const price = productPrice(r.product);
                    return <td key={r.product.id}>{price === null ? t('svc.mall.noPrice') : yuan(price)}</td>;
                  })}
                </tr>
                {axes.map((axis) => {
                  const values = rows.map((r) => r.axes.find((a) => a.key === axis.key)?.value ?? null);
                  const best = Math.max(...values.filter((v): v is number => v !== null));
                  return (
                    <tr key={axis.key}>
                      <th scope="row">{axis.label}</th>
                      {values.map((v, i) => (
                        <td key={rows[i].product.id}>{v === null ? '—' : v === best ? <b>{v}</b> : v}</td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}
