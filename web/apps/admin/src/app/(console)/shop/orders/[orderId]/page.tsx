import { notFound } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { formatShanghai } from '@/lib/format';
import { isUuid } from '@/lib/forms';
import { formatFen } from '@/lib/money';
import { ORDER_STATUS, labelOf, orderSteps, type ShopOrder } from '@/lib/ops';
import { openSection } from '@/lib/section-gate';

export const dynamic = 'force-dynamic';

export default async function ShopOrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  if (!isUuid(orderId)) notFound();
  const { locale, en, title, allowed, read } = await openSection('shop');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const found = await read<ShopOrder>(`/v1/admin/shop/orders/${orderId}`);
  if (!found.ok) {
    return (
      <>
        <PageHead title={title} />
        <LoadError code={found.code} locale={locale} retry={`/shop/orders/${orderId}`} />
      </>
    );
  }
  const order = found.data;
  const state = labelOf(ORDER_STATUS, order.status, locale);
  const address = order.address;
  return (
    <>
      <PageHead title={order.orderNo} sub={en ? 'Opening this page is recorded in the audit log: it shows the delivery address' : '本页显示收货地址，查看行为会记入审计'}>
        <a className="btn o sm" href="/shop?view=orders">
          {en ? 'Back to orders' : '返回订单列表'}
        </a>
      </PageHead>
      {order.kind === 'exchange' && <p className="notice notice-info">{en ? 'Replacement under the original payment. No additional charge.' : '换货补发单，沿用原支付订单，无需再次收款。'}</p>}
      <section className="sec">
        <dl className="facts">
          <dt>{en ? 'Status' : '状态'}</dt>
          <dd>
            <span className={`tag ${state.tone}`}>{state.text}</span>
          </dd>
          <dt>{en ? 'Placed (Shanghai)' : '下单时间（上海）'}</dt>
          <dd className="num">{formatShanghai(order.createdAt)}</dd>
          <dt>{en ? 'Payment order ID (for refunds)' : '支付订单编号（退款用）'}</dt>
          <dd>
            <code>{order.orderId}</code>
          </dd>
          <dt>{en ? 'Delivery' : '配送'}</dt>
          <dd>
            {order.method === 'pickup' ? (en ? 'Pickup' : '自提') : en ? 'Shipping' : '快递'}
            {order.trackingNo ? ` · ${order.carrier ?? ''} ${order.trackingNo}` : ''}
          </dd>
          {address ? (
            <>
              <dt>{en ? 'Address' : '收货信息'}</dt>
              <dd>
                {address.recipientName} {address.phone}
                <br />
                {[address.province, address.city, address.district, address.detail, address.postalCode].filter(Boolean).join(' ')}
              </dd>
            </>
          ) : null}
          <dt>{en ? 'Total' : '合计'}</dt>
          <dd className="num">
            {formatFen(order.goodsFen + order.shippingFeeFen)}
            {order.shippingFeeFen ? (en ? ` (shipping ${formatFen(order.shippingFeeFen)})` : `（含运费 ${formatFen(order.shippingFeeFen)}）`) : ''}
          </dd>
        </dl>
        <div className="tw">
          <table>
            <thead>
              <tr>
                <th>{en ? 'Item' : '商品'}</th>
                <th>{en ? 'Quantity' : '数量'}</th>
                <th>{en ? 'Unit price' : '单价'}</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    {item.title}
                    <div className="sub">{item.subtitle}</div>
                  </td>
                  <td className="num">{item.quantity}</td>
                  <td className="num">{formatFen(item.unitPriceFen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="actions start">
          {orderSteps(order.status, order.method).map((step) => (
            <ActionForm key={step} id={step} locale={locale} context={{ id: order.id, orderNo: order.orderNo }} />
          ))}
        </div>
      </section>
    </>
  );
}
