import type { NotificationTemplateDefinition } from '../../core/kernel/extension-points';

function template(
  templateKey: string,
  category: 'booking' | 'payment',
  titleZh: string,
  titleEn: string,
  bodyZh: string,
  bodyEn: string,
  smsKeys: readonly string[],
): NotificationTemplateDefinition {
  // No racket description or person in the text. The pickup code goes by SMS only.
  return {
    templateKey,
    moduleId: 'stringing',
    category,
    critical: false,
    titleZh,
    titleEn,
    bodyZh,
    bodyEn,
    deepLinkSchema: 'aiyundong://stringing/orders/{{stringingOrderId}}',
    paramKeys: ['stringingOrderId', 'venueName'],
    sms: 'transactional',
    smsParamKeys: smsKeys,
  };
}

const VENUE = ['venueName'] as const;
const VENUE_AND_CODE = ['venueName', 'pickupCode'] as const;

export const STRINGING_TEMPLATES: readonly NotificationTemplateDefinition[] = [
  template('stringing.order_paid', 'payment', '穿线订单已支付', 'Stringing order paid', '请把球拍送到 {{venueName}}', 'Drop your racket off at {{venueName}}', VENUE),
  template('stringing.order_ready', 'booking', '球拍已穿好', 'Racket ready', '请到 {{venueName}} 取拍并出示取拍码', 'Collect your racket at {{venueName}} with your pickup code', VENUE_AND_CODE),
  template('stringing.order_cancelled', 'payment', '穿线订单已取消', 'Stringing order cancelled', '{{venueName}} 的穿线订单已取消', 'Your stringing order at {{venueName}} was cancelled', VENUE),
  template('stringing.drop_off_overdue', 'booking', '球拍还没送到', 'Racket not dropped off', '请尽快把球拍送到 {{venueName}}，或取消订单退款', 'Drop your racket off at {{venueName}} or cancel for a refund', VENUE),
  template('stringing.collection_overdue', 'booking', '请尽快取拍', 'Please collect your racket', '你的球拍仍在 {{venueName}} 等待领取', 'Your racket is still waiting at {{venueName}}', VENUE_AND_CODE),
  template('stringing.redo_opened', 'booking', '已安排重穿', 'Restringing arranged', '{{venueName}} 将为你重新穿线', '{{venueName}} will restring your racket', VENUE),
  template('stringing.refunded', 'payment', '穿线退款', 'Stringing refund', '{{venueName}} 已为你办理退款', '{{venueName}} has refunded you', VENUE),
];
