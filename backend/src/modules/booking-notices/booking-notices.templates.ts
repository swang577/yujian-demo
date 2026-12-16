import type { NotificationTemplateDefinition } from '../../core/kernel/extension-points';

const VARIABLES = ['venueName', 'itemName', 'whenText'] as const;
const BODY_ZH = '{{venueName}} {{itemName}}，{{whenText}}';
const BODY_EN = '{{venueName}} {{itemName}}, {{whenText}}';

function template(
  templateKey: string,
  category: 'booking' | 'class',
  titleZh: string,
  titleEn: string,
  sms: 'transactional' | 'default_on',
): NotificationTemplateDefinition {
  return {
    templateKey,
    moduleId: 'booking-notices',
    category,
    critical: false,
    titleZh,
    titleEn,
    bodyZh: BODY_ZH,
    bodyEn: BODY_EN,
    deepLinkSchema: 'aiyundong://bookings/{{refType}}/{{refId}}',
    paramKeys: [...VARIABLES, 'refType', 'refId'],
    sms,
    smsParamKeys: VARIABLES,
  };
}

export const BOOKING_NOTICE_TEMPLATES: readonly NotificationTemplateDefinition[] = [
  template('notice.booking_confirmed', 'booking', '预订成功', 'Booking confirmed', 'transactional'),
  template('notice.booking_changed', 'booking', '预订时间已变更', 'Booking moved', 'transactional'),
  template('notice.booking_cancelled', 'booking', '预订已取消', 'Booking cancelled', 'transactional'),
  template('notice.booking_reminder', 'booking', '即将开始', 'Starting soon', 'default_on'),
  template('notice.class_confirmed', 'class', '报名成功', 'Class booked', 'transactional'),
  template('notice.class_changed', 'class', '课程有变更', 'Class changed', 'transactional'),
  template('notice.class_cancelled', 'class', '课程已取消', 'Class cancelled', 'transactional'),
  template('notice.class_leave', 'class', '已登记请假', 'Leave recorded', 'transactional'),
  template('notice.class_makeup', 'class', '补课已安排', 'Make-up class arranged', 'transactional'),
  template('notice.class_reminder', 'class', '即将上课', 'Class starting soon', 'default_on'),
  template('notice.share_joined', 'booking', '有人加入拼场', 'Someone joined your court', 'default_on'),
  template('notice.share_left', 'booking', '拼场有人退出', 'Someone left your court', 'default_on'),
  template('notice.share_cancelled', 'booking', '拼场已取消', 'Shared court cancelled', 'transactional'),
  template('notice.share_cancelled_refund', 'booking', '拼场已取消，款项原路退回', 'Shared court cancelled, refunding you', 'transactional'),
  template('notice.share_refunded', 'booking', '未能加入，款项原路退回', 'Not joined, refunding you', 'transactional'),
  template('notice.transfer_sold', 'booking', '场地已转出', 'Your booking was taken over', 'transactional'),
  template('notice.transfer_bought', 'booking', '场地转让成功', 'The booking is yours', 'transactional'),
  // No customer name or phone: staff open the web console for that.
  {
    ...template('notice.merchant_new_booking', 'booking', '新预订', 'New booking', 'default_on'),
    deepLinkSchema: undefined,
    paramKeys: VARIABLES,
    smsQuota: 'merchant_alert',
  },
];
