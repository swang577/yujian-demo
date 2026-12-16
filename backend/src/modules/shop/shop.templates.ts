import type { NotificationTemplateDefinition } from '../../core/kernel/extension-points';

function template(
  templateKey: string,
  category: 'gear' | 'payment',
  titleZh: string,
  titleEn: string,
  bodyZh: string,
  bodyEn: string,
  sms?: { keys: readonly string[] },
): NotificationTemplateDefinition {
  // No item names, addresses or codes: push text is visible on a locked screen. The pickup code goes by SMS only.
  return {
    templateKey,
    moduleId: 'shop',
    category,
    critical: false,
    titleZh,
    titleEn,
    bodyZh,
    bodyEn,
    deepLinkSchema: 'aiyundong://shop/orders/{{shopOrderId}}',
    paramKeys: ['shopOrderId'],
    ...(sms ? { sms: 'transactional' as const, smsParamKeys: sms.keys } : {}),
  };
}

export const SHOP_TEMPLATES: readonly NotificationTemplateDefinition[] = [
  template('shop.order_paid', 'payment', '支付成功', 'Payment received', '你的商城订单已支付成功', 'Your shop order is paid', { keys: [] }),
  template('shop.order_shipped', 'gear', '商品已发货', 'Order shipped', '你的商品已发货', 'Your order is on its way', { keys: [] }),
  template('shop.order_ready_for_pickup', 'gear', '可以取货了', 'Ready for pickup', '你的商品已到取货点，请出示取货码', 'Your order is ready. Show your pickup code', { keys: ['pickupCode'] }),
  template('shop.order_cancelled', 'payment', '订单已取消', 'Order cancelled', '你的商城订单已取消，款项原路退回', 'Your shop order was cancelled and will be refunded', { keys: [] }),
  template('shop.return_refunded', 'payment', '退款已完成', 'Refund completed', '你的退货已验收并退款', 'Your return passed inspection and was refunded', { keys: [] }),
  template('shop.return_rejected', 'gear', '售后未通过', 'Return not accepted', '你的退换货未通过验收', 'Your return did not pass inspection'),
  template('shop.exchange_approved', 'gear', '换货已通过', 'Exchange accepted', '换货商品正在准备中', 'Your replacement is being prepared'),
];
