import { ActionForm } from '@/components/action-form';
import { Empty, LoadError, NoAccess, PageHead, Tabs } from '@/components/page-parts';
import { formatShanghai } from '@/lib/format';
import { t, type Option } from '@/lib/forms';
import { formatFen } from '@/lib/money';
import {
  LISTING_STATUS,
  ORDER_STATUS,
  RETURN_STATUS,
  filterOf,
  labelOf,
  orderSteps,
  query,
  type AdminListing,
  type Movement,
  type PublicListing,
  type ShippingPolicy,
  type ShopLocation,
  type ShopOrder,
  type ShopReturn,
  type StockRow,
} from '@/lib/ops';
import { openSection } from '@/lib/section-gate';
import type { VenueLocationList } from '@/lib/views';

export const dynamic = 'force-dynamic';

const VIEWS = ['orders', 'returns', 'listings', 'stock', 'setup'] as const;
const PAGE = 50;
type Params = { orderNo?: string; view?: string; status?: string; cursor?: string; offset?: string; venue?: string };

export default async function ShopPage({ searchParams }: { searchParams: Promise<Params> }) {
  const gate = await openSection('shop');
  const { locale, en, title, allowed } = gate;
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const params = await searchParams;
  const view = filterOf(params.view, VIEWS);
  const names = { orders: en ? 'Orders' : '订单', returns: en ? 'Returns' : '退换货', listings: en ? 'Listings' : '商品', stock: en ? 'Stock' : '库存', setup: en ? 'Shipping and locations' : '运费与地点' };
  const View = { orders: Orders, returns: Returns, listings: Listings, stock: Stock, setup: Setup }[view];
  return (
    <>
      <PageHead title={title} sub={en ? 'Platform shop: fulfilment, returns, listings and stock' : '平台商城：发货、退换货、商品与库存'} />
      <Tabs label={en ? 'Shop area' : '商城分区'} current={view} items={VIEWS.map((id) => ({ id, text: names[id], href: `/shop?view=${id}` }))} />
      {await View({ gate, params })}
    </>
  );
}

type Props = { gate: Awaited<ReturnType<typeof openSection>>; params: Params };

function StatusFilter({ view, map, status, en, orderNo }: { orderNo?: string; view: string; map: Record<string, { 'zh-CN': string; en: string }>; status: string; en: boolean }) {
  return (
    <form className="filters" action="/shop" method="get">
      <input type="hidden" name="view" value={view} />
      <div className="field">
        <label htmlFor="shop-status">{en ? 'Status' : '状态'}</label>
        <select id="shop-status" name="status" defaultValue={status}>
          <option value="">{en ? 'All' : '全部'}</option>
          {Object.entries(map).map(([value, text]) => (
            <option key={value} value={value}>
              {en ? text.en : text['zh-CN']}
            </option>
          ))}
        </select>
      </div>
      {view === 'returns' && <div className="field">
        <label htmlFor="return-number">{en ? 'Order number on this page' : '本页订单号'}</label>
        <input id="return-number" name="orderNo" pattern="(AY|ay)[0-9]+" maxLength={24} defaultValue={orderNo} placeholder="AY…" />
      </div>}
      <button type="submit" className="btn sm">
        {en ? 'Filter' : '筛选'}
      </button>
    </form>
  );
}

async function Orders({ gate: { locale, en, read }, params }: Props) {
  const status = params.status && params.status in ORDER_STATUS ? params.status : '';
  const list = await read<{ items: ShopOrder[]; nextCursor: string | null }>(`/v1/admin/shop/orders?${query({ status, cursor: params.cursor, limit: 30 })}`);
  return (
    <section className="sec" aria-label={en ? 'Orders' : '订单'}>
      <StatusFilter view="orders" map={ORDER_STATUS} status={status} en={en} />
      {!list.ok ? (
        <LoadError code={list.code} locale={locale} retry="/shop?view=orders" />
      ) : list.data.items.length === 0 ? (
        <Empty title={en ? 'No shop orders' : '没有商城订单'} />
      ) : (
        <ul className="rows top">
          {list.data.items.map((order) => {
            const state = labelOf(ORDER_STATUS, order.status, locale);
            return (
              <li key={order.id}>
                <div>
                  <a href={`/shop/orders/${order.id}`}>
                    <b>{order.orderNo}</b>
                  </a>{' '}
                  <span className={`tag ${state.tone}`}>{state.text}</span> <span className="tag">{order.method === 'pickup' ? (en ? 'Pickup' : '自提') : en ? 'Shipping' : '快递'}</span>
                  {order.kind === 'exchange' ? <span className="tag m">{en ? 'Replacement · no extra payment' : '换货补发 · 无需付款'}</span> : null}
                  <div className="sub">
                    <span className="num">{formatShanghai(order.createdAt)}</span> · <span className="num">{formatFen(order.goodsFen + order.shippingFeeFen)}</span> ·{' '}
                    {order.items.map((item) => `${item.title} ×${item.quantity}`).join('、')}
                    {order.trackingNo ? ` · ${order.carrier ?? ''} ${order.trackingNo}` : ''}
                  </div>
                  <div className="actions start">
                    {orderSteps(order.status, order.method).map((step) => (
                      <ActionForm key={`${order.id}-${step}`} id={step} locale={locale} context={{ id: order.id, orderNo: order.orderNo }} />
                    ))}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {list.ok && (params.cursor || list.data.nextCursor) ? (
        <p className="more">
          {params.cursor ? (
            <a className="btn o sm" href={`/shop?${query({ view: 'orders', status })}`}>
              {en ? 'First page' : '回到第一页'}
            </a>
          ) : null}{' '}
          {list.data.nextCursor ? (
            <a className="btn o sm" href={`/shop?${query({ view: 'orders', status, cursor: list.data.nextCursor })}`}>
              {en ? 'Next page' : '下一页'}
            </a>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}

async function Returns({ gate: { locale, en, read }, params }: Props) {
  const status = params.status && params.status in RETURN_STATUS ? params.status : '';
  const [list, recent] = await Promise.all([
    read<{ items: ShopReturn[] }>(`/v1/admin/shop/returns?${query({ status, limit: PAGE })}`),
    read<{ items: ShopOrder[] }>('/v1/admin/shop/orders?limit=50'),
  ]);
  // Use the address-free order list. Opening individual details is audited.
  const orders = new Map((recent.ok ? recent.data.items : []).map(o => [o.id, o]));
  const orderNo = typeof params.orderNo === 'string' ? params.orderNo.trim().toUpperCase() : '';
  const rows = list.ok ? list.data.items.filter(item => !orderNo || orders.get(item.shopOrderId)?.orderNo === orderNo) : [];
  return (
    <section className="sec" aria-label={en ? 'Returns' : '退换货'}>
      <StatusFilter view="returns" orderNo={orderNo} map={RETURN_STATUS} status={status} en={en} />
      {!list.ok ? (
        <LoadError code={list.code} locale={locale} retry="/shop?view=returns" />
      ) : rows.length === 0 ? (
        <Empty title={orderNo ? (en ? 'No matching order among recent orders on this page' : '当前页近期订单中没有匹配项') : en ? 'No returns or exchanges' : '没有退换货申请'} />
      ) : (
        <ul className="rows top">
          {rows.sort((a,b) => b.createdAt.localeCompare(a.createdAt)).map((item) => {
            const order = orders.get(item.shopOrderId);
            const state = labelOf(RETURN_STATUS, item.status, locale);
            const context = { id: item.id, kind: item.kind, status: item.status };
            return (
              <li key={item.id}>
                <div>
                  <span className="tag">{item.kind === 'exchange' ? (en ? 'Exchange' : '换货') : en ? 'Return' : '退货'}</span> <span className={`tag ${state.tone}`}>{state.text}</span>{' '}
                  {item.refundFen > 0 ? <b className="num">{formatFen(item.refundFen)}</b> : null}
                  {item.shippingRefundFen > 0 && <small> ({en ? 'incl. shipping' : '含运费'} {formatFen(item.shippingRefundFen)})</small>}
                  {order && <div>{item.items.map(line => {
                    const product = order.items.find(i => i.id === line.itemId);
                    return product && <span key={line.itemId}>{product.title} {product.subtitle} ×{line.quantity} </span>;
                  })}</div>}
                  {item.reason ? <p className="quote">{item.reason}</p> : null}
                  <div className="sub">
                    <span className="num">{formatShanghai(item.createdAt)}</span> · <a href={`/shop/orders/${item.shopOrderId}`}>{en ? 'Order' : '查看订单'} {order?.orderNo}</a>
                    {item.replacementShopOrderId && <> · <a href={`/shop/orders/${item.replacementShopOrderId}`}>{en ? 'View replacement' : '查看换货订单'}</a></>} ·{' '}
                    {en ? `${item.items.reduce((n, i) => n + i.quantity, 0)} item(s)` : `${item.items.reduce((n, i) => n + i.quantity, 0)} 件`}
                    {item.rejectReason ? ` · ${item.rejectReason}` : ''}
                  </div>
                  {item.status === 'requested' ? <ActionForm key={`${item.id}-receive`} id="shopReturnReceive" locale={locale} context={context} /> : null}
                  {item.status === 'refunding' ? (
                    <ActionForm id="shopReturnFinish" locale={locale} context={context} />
                  ) : item.status === 'received' ? (
                    <details className="op">
                      <summary>{en ? 'Inspect' : '验货'}</summary>
                      <ActionForm key={`${item.id}-inspect`} id="shopReturnInspect" locale={locale} context={context} />
                    </details>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

async function Listings({ gate: { locale, en, read }, params }: Props) {
  const offset = Math.max(0, Number(params.offset) || 0);
  const [list, published] = await Promise.all([
    read<{ items: AdminListing[] }>(`/v1/admin/shop/listings?${query({ limit: PAGE, offset })}`),
    // Names come from the public list, so only published listings have one.
    read<{ items: PublicListing[] }>('/v1/shop/listings?limit=50'),
  ]);
  const known = new Map((published.ok ? (published.data.items ?? []) : []).map((item) => [item.id, item]));
  return (
    <section className="sec" aria-label={en ? 'Listings' : '商品'}>
      <p className="notice notice-info">
        {en
          ? 'The backend has no admin lookup of gear variants: copy the variant ID from the catalogue. Names show for published listings only.'
          : '后端没有装备规格查询接口，请从装备目录复制规格编号。仅在售商品显示名称。'}
      </p>
      <details className="op">
        <summary>{en ? 'New listing' : '新建商品'}</summary>
        <ActionForm id="shopListingCreate" locale={locale} />
      </details>
      {!list.ok ? (
        <LoadError code={list.code} locale={locale} retry="/shop?view=listings" />
      ) : list.data.items.length === 0 ? (
        <Empty title={en ? 'No listings yet' : '还没有商品'} />
      ) : (
        <ul className="rows top">
          {list.data.items.map((item) => {
            const state = labelOf(LISTING_STATUS, item.status, locale);
            const found = known.get(item.id);
            const name = found ? [en ? found.nameEn : found.nameZh, found.sizeLabel].filter(Boolean).join(' ') : `${en ? 'Variant' : '规格'} ${item.variantId.slice(0, 8)}`;
            const context = { id: item.id, name, price: formatFen(item.priceFen) };
            return (
              <li key={item.id}>
                <div>
                  <b>{name}</b> <span className={`tag ${state.tone}`}>{state.text}</span> <span className="num">{formatFen(item.priceFen)}</span>
                  <div className="sub">
                    {en ? 'Variant ' : '规格 '}
                    <code>{item.variantId}</code>
                  </div>
                  <ActionForm key={`${item.id}-${item.status}`} id={item.status === 'published' ? 'shopUnpublish' : 'shopPublish'} locale={locale} context={context} />
                  <details className="op">
                    <summary>{en ? 'Change price' : '改价'}</summary>
                    <ActionForm id="shopListingPrice" locale={locale} context={context} />
                  </details>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {list.ok && (offset > 0 || list.data.items.length === PAGE) ? (
        <p className="more">
          {offset > 0 ? (
            <a className="btn o sm" href={`/shop?view=listings&offset=${Math.max(0, offset - PAGE)}`}>
              {en ? 'Previous page' : '上一页'}
            </a>
          ) : null}{' '}
          {list.data.items.length === PAGE ? (
            <a className="btn o sm" href={`/shop?view=listings&offset=${offset + PAGE}`}>
              {en ? 'Next page' : '下一页'}
            </a>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}

async function Stock({ gate: { locale, en, read }, params }: Props) {
  const offset = Math.max(0, Number(params.offset) || 0);
  const [locations, stock, ledger, published] = await Promise.all([
    read<{ items: ShopLocation[] }>('/v1/admin/shop/locations'),
    read<{ items: StockRow[] }>(`/v1/admin/shop/stock?${query({ limit: PAGE, offset })}`),
    read<{ items: Movement[]; nextCursor: string | null }>(`/v1/admin/shop/stock/movements?${query({ limit: 20, cursor: params.cursor })}`),
    read<{ items: PublicListing[] }>('/v1/shop/listings?limit=50'),
  ]);
  const labels = new Map((published.ok ? published.data.items : []).map(i => [i.variantId,
    [en ? i.nameEn : i.nameZh, i.sizeLabel, i.sku].filter(Boolean).join(' · ')]));
  const movement: Record<string, string> = {
    receipt: '入库', adjustment: '盘点调整', transfer_out: '调出', transfer_in: '调入',
    reserve: '预占', release: '释放预占', fulfil: '出库', return_restock: '退货入库',
  };
  const names = new Map((locations.ok ? locations.data.items : []).map((item) => [item.id, item.name]));
  const options: Option[] = (locations.ok ? locations.data.items : []).filter((l) => l.active).map((l) => ({ value: l.id, label: { 'zh-CN': l.name, en: l.name } }));
  const forms = [
    ['shopReceipt', en ? 'Receive stock' : '入库', { locationId: options }],
    ['shopAdjust', en ? 'Adjust stock' : '盘点调整', { locationId: options }],
    ['shopTransfer', en ? 'Transfer between locations' : '地点间调拨', { fromLocationId: options, toLocationId: options }],
  ] as const;
  return (
    <>
      <section className="sec" aria-labelledby="stock-h">
        <div className="sh">
          <h2 id="stock-h">{en ? 'Stock levels' : '库存'}</h2>
        </div>
        {!locations.ok ? (
          <LoadError code={locations.code} locale={locale} retry="/shop?view=stock" />
        ) : options.length === 0 ? (
          <p className="notice notice-warn">
            {en ? 'Create an active location first, under ' : '请先新建启用的库存地点：'}
            <a href="/shop?view=setup">{en ? 'Shipping and locations' : '运费与地点'}</a>
          </p>
        ) : (
          forms.map(([id, label, choices]) => (
            <details className="op" key={id}>
              <summary>{label}</summary>
              <ActionForm id={id} locale={locale} choices={choices} />
            </details>
          ))
        )}
        {!stock.ok ? (
          <LoadError code={stock.code} locale={locale} retry="/shop?view=stock" />
        ) : stock.data.items.length === 0 ? (
          <Empty title={en ? 'No stock recorded' : '还没有库存记录'} />
        ) : (
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>{en ? 'Location' : '地点'}</th>
                  <th>{en ? 'Variant' : '规格'}</th>
                  <th>{en ? 'On hand' : '在库'}</th>
                  <th>{en ? 'Reserved' : '预占'}</th>
                </tr>
              </thead>
              <tbody>
                {stock.data.items.map((row) => (
                  <tr key={`${row.locationId}-${row.variantId}`}>
                    <td>{names.get(row.locationId) ?? row.locationId}</td>
                    <td>
                      <div>{labels.get(row.variantId)}</div>
                      <code>{row.variantId}</code>
                    </td>
                    <td className="num">{row.onHand}</td>
                    <td className="num">{row.reserved}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {stock.ok && (offset > 0 || stock.data.items.length === PAGE) ? (
          <p className="more">
            {offset > 0 ? (
              <a className="btn o sm" href={`/shop?view=stock&offset=${Math.max(0, offset - PAGE)}`}>
                {en ? 'Previous page' : '上一页'}
              </a>
            ) : null}{' '}
            {stock.data.items.length === PAGE ? (
              <a className="btn o sm" href={`/shop?view=stock&offset=${offset + PAGE}`}>
                {en ? 'Next page' : '下一页'}
              </a>
            ) : null}
          </p>
        ) : null}
      </section>
      <section className="sec" aria-labelledby="ledger-h">
        <div className="sh">
          <h2 id="ledger-h">{en ? 'Stock ledger' : '库存流水'}</h2>
        </div>
        {!ledger.ok ? (
          <LoadError code={ledger.code} locale={locale} retry="/shop?view=stock" />
        ) : ledger.data.items.length === 0 ? (
          <Empty title={en ? 'No movements yet' : '还没有流水'} />
        ) : (
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>{en ? 'Time (Shanghai)' : '时间（上海）'}</th>
                  <th>{en ? 'Kind' : '类型'}</th>
                  <th>{en ? 'Location' : '地点'}</th>
                  <th>{en ? 'Variant' : '规格'}</th>
                  <th>{en ? 'On hand / reserved' : '在库 / 预占变化'}</th>
                  <th>{en ? 'Note' : '备注'}</th>
                </tr>
              </thead>
              <tbody>
                {ledger.data.items.map((row) => (
                  <tr key={row.id}>
                    <td className="num">{formatShanghai(row.createdAt)}</td>
                    <td>{en ? row.kind.replaceAll('_', ' ') : movement[row.kind] ?? row.kind}</td>
                    <td>{names.get(row.locationId) ?? row.locationId}</td>
                    <td>
                      <div>{labels.get(row.variantId)}</div>
                      <code>{row.variantId}</code>
                    </td>
                    <td className="num">
                      {row.onHandDelta} / {row.reservedDelta}
                    </td>
                    <td>{row.note ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {ledger.ok && ledger.data.nextCursor ? (
          <p className="more">
            <a className="btn o sm" href={`/shop?${query({ view: 'stock', offset, cursor: ledger.data.nextCursor })}`}>
              {en ? 'Older movements' : '更早的流水'}
            </a>
          </p>
        ) : null}
      </section>
    </>
  );
}

async function Setup({ gate: { locale, en, read }, params }: Props) {
  const venueName = (params.venue ?? '').trim().slice(0, 80);
  const [policy, locations, venues] = await Promise.all([
    read<ShippingPolicy>('/v1/shop/shipping-policy'),
    read<{ items: ShopLocation[] }>('/v1/admin/shop/locations'),
    read<VenueLocationList>(`/v1/admin/venues/locations?${query({ q: venueName || undefined, limit: 50 })}`),
  ]);
  const venueChoices: Option[] = [
    { value: '', label: t('请选择场馆地点', 'Choose a venue location') },
    ...(venues.ok ? venues.data.items : []).map((v) => {
      const text = [v.venueName, v.name, v.addressLine].filter(Boolean).join(' · ');
      return { value: v.locationId, label: t(text, text) };
    }),
  ];
  const yuan = (fen: number) => (fen / 100).toFixed(2);
  return (
    <>
      <section className="sec" aria-labelledby="ship-h">
        <div className="sh">
          <h2 id="ship-h">{en ? 'Shipping fees' : '运费规则'}</h2>
        </div>
        {!policy.ok ? (
          <LoadError code={policy.code} locale={locale} retry="/shop?view=setup" />
        ) : (
          <>
            <p>
              {en ? 'Current: fee ' : '当前：运费 '}
              <b className="num">{formatFen(policy.data.shippingFeeFen)}</b>
              {en ? ', free from ' : '，满 '}
              <b className="num">{formatFen(policy.data.freeShippingThresholdFen)}</b>
              {en ? '' : ' 包邮'}
            </p>
            <ActionForm
              key={`${policy.data.shippingFeeFen}-${policy.data.freeShippingThresholdFen}`}
              id="shopSettings"
              locale={locale}
              context={{ fee: yuan(policy.data.shippingFeeFen), threshold: yuan(policy.data.freeShippingThresholdFen) }}
            />
          </>
        )}
      </section>
      <section className="sec" aria-labelledby="loc-h">
        <div className="sh">
          <h2 id="loc-h">{en ? 'Warehouses and pickup points' : '仓库与自提点'}</h2>
        </div>
        <details className="op" open={Boolean(venueName)}>
          <summary>{en ? 'New location' : '新建地点'}</summary>
          <form className="filters" action="/shop" method="get" role="search">
            <input type="hidden" name="view" value="setup" />
            <div className="field">
              <label htmlFor="venue-q">{en ? 'Find a venue by name (for pickup points)' : '按名称查找场馆（用于自提点）'}</label>
              <input id="venue-q" name="venue" defaultValue={venueName} autoComplete="off" />
            </div>
            <button type="submit" className="btn o sm">
              {en ? 'Find' : '查找'}
            </button>
          </form>
          {!venues.ok ? (
            <LoadError code={venues.code} locale={locale} retry="/shop?view=setup" />
          ) : venues.data.nextCursor ? (
            <p className="notice notice-info">{en ? 'Only the first 50 venues are listed. Search by name to narrow them.' : '只列出前 50 个场馆地点，请按名称查找。'}</p>
          ) : null}
          <ActionForm key={venueName} id="shopLocationCreate" locale={locale} choices={{ tenantLocationId: venueChoices }} />
        </details>
        {!locations.ok ? (
          <LoadError code={locations.code} locale={locale} retry="/shop?view=setup" />
        ) : locations.data.items.length === 0 ? (
          <Empty title={en ? 'No locations yet' : '还没有库存地点'} />
        ) : (
          <ul className="rows top">
            {locations.data.items.map((item) => (
              <li key={item.id}>
                <div>
                  <b>{item.name}</b> <span className="tag">{item.kind === 'pickup' ? (en ? 'Pickup point' : '自提点') : en ? 'Warehouse' : '仓库'}</span>
                  <span className={`tag ${item.active ? 'g' : 'r'}`}>{item.active ? (en ? 'Active' : '启用') : en ? 'Off' : '停用'}</span>
                  <div className="sub">{[item.province, item.city, item.district, item.addressLine].filter(Boolean).join(' ')}</div>
                  <details className="op">
                    <summary>{en ? 'Edit' : '修改'}</summary>
                    <ActionForm id="shopLocationPatch" locale={locale} context={{ id: item.id, name: item.name, active: String(item.active) }} />
                  </details>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
