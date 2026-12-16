import type { NotificationTemplateDefinition } from '../../core/kernel/extension-points';

function template(
  templateKey: string,
  titleZh: string,
  titleEn: string,
  bodyZh: string,
  bodyEn: string,
): NotificationTemplateDefinition {
  // No participant or event names: push text is visible on a locked screen.
  return {
    templateKey,
    moduleId: 'events',
    category: 'booking',
    critical: false,
    titleZh,
    titleEn,
    bodyZh,
    bodyEn,
    deepLinkSchema: 'aiyundong://events/{{eventId}}',
    paramKeys: ['eventId'],
  };
}

export const EVENT_TEMPLATES: readonly NotificationTemplateDefinition[] = [
  template('events.signup_confirmed', '报名成功', 'Signup confirmed', '你的活动报名已确认', 'Your event signup is confirmed'),
  template('events.event_cancelled', '活动已取消', 'Event cancelled', '你报名的活动已取消', 'An event you signed up for was cancelled'),
  template('events.entry_removed', '报名已移除', 'Signup removed', '主办方移除了你的报名', 'The host removed your signup'),
  template('events.place_offered', '名额待支付', 'Place offered', '你有一个报名名额，请在截止前支付', 'A place is waiting for your payment before it expires'),
  template('events.invitation_waiting', '待接受邀请', 'Invitation waiting', '你有一项报名邀请待处理', 'A signup invitation is waiting for you'),
  template('events.event_changed', '活动有变更', 'Event changed', '你报名的活动时间或场地有变更', 'The time or venue of your event changed'),
  template('events.entry_lapsed', '报名未生效', 'Signup lapsed', '一项报名已失效', 'A signup is no longer active'),
];
