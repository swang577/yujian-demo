import type { Locale } from './i18n';

export type ApiError = {
  code: string;
  requestId?: string;
  category?: string;
};

export type ErrorCopy = { message: string; hint: string };

type Row = { zh: [string, string]; en: [string, string] };

/** One table: backend error code to message and fix hint, both locales. Raw backend text is never shown. */
export const ERROR_TABLE: Record<string, Row> = {
  PHONE_REGION_NOT_SUPPORTED: { zh: ['仅支持中国大陆手机号', '请输入 11 位手机号'], en: ['Only mainland China numbers are supported', 'Enter an 11-digit mobile number'] },
  OTP_RESEND_COOLDOWN: { zh: ['验证码发送太频繁', '请等待 60 秒后重试'], en: ['Code requested too often', 'Wait 60 seconds'] },
  OTP_PHONE_DAILY_LIMIT: { zh: ['今天获取验证码次数已达上限', '请明天再试'], en: ['Daily code limit reached', 'Try again tomorrow'] },
  OTP_IP_HOURLY_LIMIT: { zh: ['当前网络获取验证码次数过多', '请一小时后再试'], en: ['Too many codes from this network', 'Try again in an hour'] },
  TOO_MANY_REQUESTS: { zh: ['请求太频繁', '请稍后再试'], en: ['Too many requests', 'Try again shortly'] },
  OTP_INVALID: { zh: ['验证码不正确', '请检查短信，剩余次数有限'], en: ['Incorrect code', 'Check the SMS; attempts are limited'] },
  OTP_EXPIRED: { zh: ['验证码已过期或未获取', '请重新获取验证码'], en: ['Code expired or not requested', 'Request a new code'] },
  OTP_MAX_ATTEMPTS: { zh: ['验证码错误次数过多', '请重新获取验证码'], en: ['Too many wrong codes', 'Request a new code'] },
  VALIDATION_FAILED: { zh: ['填写的内容有误', '请检查标红的字段'], en: ['Some details are invalid', 'Check the highlighted fields'] },
  UNAUTHORIZED: { zh: ['登录已失效', '请重新登录'], en: ['Your session has ended', 'Sign in again'] },
  REFRESH_REUSE_DETECTED: { zh: ['登录状态异常，已退出', '请重新登录'], en: ['Session problem, signed out', 'Sign in again'] },
  CSRF_MISMATCH: { zh: ['页面已过期', '请刷新页面后重试'], en: ['Page expired', 'Refresh and retry'] },
  NOT_HOUSEHOLD_GUARDIAN: { zh: ['你不是该家庭的监护人', '请切换到你自己的家庭'], en: ['You are not the guardian of this household', 'Switch to your own household'] },
  GUARDIAN_CONSENT_REQUIRED: { zh: ['需要监护人同意', '请先完成监护人同意'], en: ['Guardian consent is required', 'Complete guardian consent first'] },
  SENSITIVE_CONSENT_REQUIRED: { zh: ['需要你的单独同意', '请在“隐私与同意”中开启'], en: ['Separate consent is required', 'Enable it under Privacy and consent'] },
  CONSENT_REQUIRED: { zh: ['请先确认最新协议', '前往确认'], en: ['Please accept the latest terms', 'Review now'] },
  COACH_MEASUREMENT_NOT_ALLOWED: { zh: ['无权以教练身份记录', '联系客服'], en: ['Not allowed to record as coach', 'Contact support'] },
  MEMBER_NOT_ACTIVE: { zh: ['该成员尚未生效', '请先完成监护人同意'], en: ['This member is not active yet', 'Complete guardian consent first'] },
  HOUSEHOLD_MEMBER_LIMIT: { zh: ['每个家庭最多 8 名成员', '可新建一个家庭'], en: ['A household holds up to 8 members', 'Create another household'] },
  CONFLICT: { zh: ['操作冲突或重复', '刷新后重试；如已有“本人”成员，无法重复添加'], en: ['Conflict or duplicate', 'Refresh; only one "myself" member per household'] },
  NOTIFY_ALREADY_REGISTERED: { zh: ['已登记过开放通知', '无需重复登记'], en: ['Already registered', 'Nothing more to do'] },
  SPORT_CLOSED: { zh: ['该项目尚未开放', '可点“开放时通知我”'], en: ['This sport is not open yet', 'Tap "Notify me"'] },
  SPORT_NOT_FOUND: { zh: ['没有这个项目', '返回项目列表'], en: ['Sport not found', 'Back to sports'] },
  PROFILE_SCHEMA_INVALID: { zh: ['档案内容不符合该项目要求', '检查剑种与握把组合、必填项'], en: ["Profile doesn't match the sport's rules", 'Check weapon and grip, and required fields'] },
  DOCUMENT_VERSION_NOT_FOUND: { zh: ['找不到该协议版本', '文档尚未发布，请稍后再试'], en: ['Document version not found', 'Not published yet, try later'] },
  NOT_FOUND: { zh: ['没有找到', '返回上一页'], en: ['Not found', 'Go back'] },
  MEMBER_NOT_FOUND: { zh: ['没有找到', '返回上一页'], en: ['Not found', 'Go back'] },
  INTERNAL_ERROR: { zh: ['服务暂时不可用', '稍后重试'], en: ['Service temporarily unavailable', 'Try again shortly'] },
  UPSTREAM_UNAVAILABLE: { zh: ['服务暂时不可用', '稍后重试'], en: ['Service temporarily unavailable', 'Try again shortly'] },
  METHOD_NOT_ALLOWED: { zh: ['不支持的操作', '刷新页面后重试'], en: ['Operation not supported', 'Refresh and retry'] },
  PAYLOAD_TOO_LARGE: { zh: ['提交的内容太长', '请缩短后重试'], en: ['The request is too large', 'Shorten it and retry'] },
  // casual games
  EVENT_NOT_FOUND: { zh: ['找不到这场活动', '可能已下架，请返回列表'], en: ['Event not found', 'It may have been removed. Go back to the list'] },
  EVENT_FULL: { zh: ['名额刚刚满了', '可以加入候补'], en: ['It just filled up', 'You can join the waitlist'] },
  SIGNUP_CLOSED: { zh: ['报名已截止', '看看其他场次'], en: ['Signup is closed', 'Try another one'] },
  SIGNUP_NOT_OPEN: { zh: ['报名尚未开始', '请稍后再来'], en: ['Signup is not open yet', 'Come back later'] },
  ALREADY_SIGNED_UP: { zh: ['已经报过名了', '在“我的报名”查看'], en: ['Already signed up', 'See My signups'] },
  NOT_ELIGIBLE: { zh: ['该成员不符合报名要求', '请换一位成员'], en: ['This member does not meet the rules', 'Pick another member'] },
  PAYER_ONLY_AFTER_CUTOFF: { zh: ['已过退款截止时间，仅付款人可取消', '请联系付款人，取消后不退款'], en: ['Only the payer can cancel after the refund deadline', 'Contact the payer. Cancellation will not return the fee.'] },
  EVENT_HAS_RESULTS: { zh: ['已有比赛成绩，不能取消活动', '如成绩有误，请联系主办方'], en: ['This game already has results and cannot be cancelled', 'Contact the organizer if the results are incorrect'] },
  EVENT_NOT_EDITABLE: { zh: ['当前状态不能进行此操作', '刷新页面查看最新状态'], en: ['Not allowed in this state', 'Refresh to see its state'] },
  INVITE_INVALID: { zh: ['邀请链接无效或已被使用', '请让搭档重新报名并发送新链接'], en: ['This invite link is not valid or was already used', 'Ask your partner for a new one'] },
  INVITE_EXPIRED: { zh: ['邀请已过期', '请让对方重新发起'], en: ['The invitation has expired', 'Ask for a new one'] },
  INVITE_DECLINED: { zh: ['这条邀请此前已被婉拒', '如需参加请自行报名'], en: ['This invitation was declined before', 'Sign up yourself if you want to play'] },
  NOT_CLUB_STUDENT: { zh: ['该成员不是本俱乐部学员', '请让本人或监护人自行报名'], en: ['Not a student of this club', 'The family can sign up themselves'] },
  REFUND_ACK_REQUIRED: { zh: ['现在取消不退款', '请确认后再取消'], en: ['Cancelling now is not refunded', 'Confirm to cancel'] },
  HOST_NOT_ACCEPTING_RANKED: { zh: ['该俱乐部不接受用户发起的积分局', '换一个场馆，或取消勾选“积分局”'], en: ['This club does not accept ranked games from players', 'Choose another venue, or untick Ranked game'] },
  GAME_LIMIT_REACHED: { zh: ['发起的球局太多了', '最多同时 5 场、每天 10 场，请稍后再发起'], en: ['Too many games', 'At most 5 upcoming and 10 a day'] },
  PHONE_VERIFICATION_REQUIRED: { zh: ['需要先完成手机实名', '请用手机号登录后重试'], en: ['A verified phone is required', 'Sign in with your phone and retry'] },
  CONTENT_REJECTED: { zh: ['内容未通过审核', '修改标题或说明后再提交'], en: ['This content was not accepted', 'Edit the title or notes and retry'] },
  VENUE_NOT_FOUND: { zh: ['该场馆已不可用', '请换一个场馆'], en: ['That venue is not available', 'Choose another venue'] },
  IDEMPOTENCY_KEY_REUSED: { zh: ['这次提交和上一次不一致', '刷新页面后重试'], en: ['This request changed mid-way', 'Refresh and retry'] },
  NETWORK: { zh: ['网络连接失败', '请检查网络后重试'], en: ['Network connection failed', 'Check your connection and retry'] },
  UNEXPECTED_SHAPE: { zh: ['服务返回了意料之外的数据', '稍后重试'], en: ['The service returned unexpected data', 'Try again shortly'] },
  // services and community
  FORBIDDEN: { zh: ['没有权限进行此操作', '请确认登录账号'], en: ['You are not allowed to do this', 'Check which account you are using'] },
  REAL_NAME_REQUIRED: { zh: ['需要先完成手机实名', '请用手机号登录后重试'], en: ['A verified phone is required', 'Sign in with your phone and retry'] },
  MODERATION_REJECTED: { zh: ['内容未通过审核', '请修改后重试'], en: ['This content was not accepted', 'Edit it and retry'] },
  REVIEW_ALREADY_EXISTS: { zh: ['你已经评价过了', '同一对象只能评价一次'], en: ['You have already reviewed this', 'One review per item'] },
  REVIEW_VERIFICATION_FAILED: { zh: ['无法核验这条评价', '请检查订单或预订信息'], en: ['This review could not be verified', 'Check the order or booking'] },
  ALREADY_ENROLLED: { zh: ['该成员已报名这节课', '在“我的预约”里查看'], en: ['Already enrolled in this session', 'See My bookings'] },
  SESSION_FULL: { zh: ['这节课刚刚报满', '请选择其他场次'], en: ['This session just filled up', 'Pick another session'] },
  GUARDIAN_REQUIRED: { zh: ['需要监护人操作', '请由监护人账号报名'], en: ['A guardian must do this', 'Enrol from the guardian account'] },
  ADVISOR_RATE_LIMITED: { zh: ['提问太频繁', '请稍后再问'], en: ['Too many questions', 'Ask again later'] },
  AI_NOT_FILED: { zh: ['AI 顾问暂未开放', '请稍后再试'], en: ['The AI advisor is not available', 'Try again later'] },
  MEMBER_CONTEXT_FORBIDDEN: { zh: ['无权使用这位成员的档案', '请切换成员后重试'], en: ["You can't use this member's profile", 'Switch member and retry'] },
  SESSION_NOT_FOUND: { zh: ['对话已结束', '刷新页面后重新提问'], en: ['The conversation ended', 'Refresh and ask again'] },
  LOCKER_MEMBER_FORBIDDEN: { zh: ['无权查看这个装备库', '仅本人或监护人可以操作'], en: ['No access to this gear locker', 'Only the member or a guardian'] },
  // booking and commerce
  SLOT_UNAVAILABLE: { zh: ['这个时段刚被别人订走', '请换一个时段'], en: ['That slot was just taken', 'Pick another time'] },
  SLOT_NOT_CONTIGUOUS: { zh: ['只能订同一场地的连续时段', '请重新选择'], en: ['Pick consecutive slots on one court', 'Choose again'] },
  HOLD_EXPIRED: { zh: ['场地保留已过期', '请重新选场'], en: ['The court hold expired', 'Pick again'] },
  HOLD_FAILED: { zh: ['场地保留失败', '请重新选场'], en: ['The court could not be held', 'Pick again'] },
  ORDER_EXPIRED: { zh: ['订单已超时', '请重新选场'], en: ['The order timed out', 'Pick again'] },
  ORDER_NOT_PAYABLE: { zh: ['订单当前不能支付', '刷新订单状态'], en: ['This order cannot be paid now', 'Refresh the order'] },
  ORDER_NOT_CANCELLABLE: { zh: ['订单当前不能取消', '刷新订单状态'], en: ['This order cannot be cancelled', 'Refresh the order'] },
  CANCEL_NOT_REFUNDABLE: { zh: ['现在不能按原条件取消', '免费取消时间可能已过，请重新确认或联系场馆'], en: ['It cannot be cancelled on those terms now', 'The free time may have passed; check again or contact the venue'] },
  RATE_LIMITED: { zh: ['操作太频繁', '请稍后再试'], en: ['Too many attempts', 'Try again later'] },
  PAYMENTS_LIVE_DISABLED: { zh: ['真实支付尚未开通', '目前只支持模拟支付'], en: ['Live payments are not enabled', 'Only mock payment works'] },
  PAYMENT_PROVIDER_ERROR: { zh: ['支付服务出错', '稍后重试'], en: ['The payment service failed', 'Try again shortly'] },
  PAYMENT_PROVIDER_UNAVAILABLE: { zh: ['支付服务暂时不可用', '稍后重试'], en: ['The payment service is unavailable', 'Try again shortly'] },
  LINE_PROVIDER_ERROR: { zh: ['现在无法下单', '报名费须单独下单，请到“订单”或“我的报名”核对订单和名额'], en: ['The order could not be created', 'Pay event fees separately. Check Orders or My signups for an existing order or expired hold'] },
  LOCATION_NOT_FOUND: { zh: ['没有找到这个场馆', '联系客服'], en: ['Venue not found', 'Contact support'] },
  // lessons, packages, classes, account, media
  LESSON_TYPE_INVALID: { zh: ['不支持的课程类型', '请重新选择'], en: ['Unsupported lesson type', 'Choose again'] },
  COACH_NOT_FOUND: { zh: ['这位教练暂时不可预约', '请选择其他教练'], en: ['This coach cannot be booked now', 'Pick another coach'] },
  MEMBER_NOT_ELIGIBLE: { zh: ['这位成员不能购买或使用', '请切换成员，未满 14 岁需先完成监护人同意'], en: ['This member is not eligible', 'Switch member; under-14s need guardian consent'] },
  TENANT_NOT_FOUND: { zh: ['场馆暂时不可用', '稍后重试'], en: ['The venue is not available', 'Try again shortly'] },
  NOT_ENROLLED: { zh: ['这位成员没有报名这节课', '刷新页面后查看'], en: ['This member is not enrolled', 'Refresh the page'] },
  REVIEW_EDIT_WINDOW_CLOSED: { zh: ['评价发布超过 7 天，不能修改', '如有问题请联系客服'], en: ['Reviews can only be edited for 7 days', 'Contact support'] },
  DSR_ALREADY_OPEN: { zh: ['已经有一个进行中的同类请求', '请等待处理完成'], en: ['A request of this type is already open', 'Wait for it to finish'] },
  ACCOUNT_PENDING_DELETION: { zh: ['账号正在注销中', '到账号页面撤销注销'], en: ['This account is being deleted', 'Cancel the deletion on the account page'] },
  UNSUPPORTED_MEDIA_TYPE: { zh: ['只支持 JPG、PNG、WebP 图片', '请换一张图片'], en: ['Only JPG, PNG and WebP images', 'Pick another image'] },
  IMAGE_TOO_LARGE: { zh: ['图片超过 10 MB', '请压缩后重试'], en: ['The image is over 10 MB', 'Compress it and retry'] },
  UPLOAD_FAILED: { zh: ['图片上传失败', '请重试'], en: ['The upload failed', 'Try again'] },
  UPLOAD_VALIDATION_FAILED: { zh: ['图片校验未通过', '请重新选择图片'], en: ['The image failed validation', 'Pick it again'] },
  UPLOAD_EXPIRED: { zh: ['上传已超时', '请重新选择图片'], en: ['The upload timed out', 'Pick it again'] },
  ASSET_REJECTED: { zh: ['图片未通过审核', '请换一张图片'], en: ['The image was not accepted', 'Pick another image'] },
  ASSET_NOT_USABLE: { zh: ['图片还在审核中', '稍后重试上传'], en: ['The image is still being checked', 'Try uploading again shortly'] },
  REVIEW_TARGET_UNKNOWN: { zh: ['无法对它写评价', '返回上一页'], en: ['This cannot be reviewed', 'Go back'] },
  // booking options, member card, court sharing
  BOOKING_SUSPENDED: { zh: ['缺席次数过多，暂时不能在本店预订', '到期后自动恢复，或联系场馆'], en: ['Booking is suspended here after missed visits', 'It lifts automatically, or contact the venue'] },
  BOOKING_LIMIT_REACHED: { zh: ['当天预订次数已达上限', '换一天，或先取消一笔预订'], en: ['Daily booking limit reached', 'Pick another day or cancel one booking'] },
  BOOKING_TOO_FAR_AHEAD: { zh: ['这个日期还不能预订', '请选更近的日期'], en: ['That date is not open for booking yet', 'Pick an earlier date'] },
  BOOKING_IN_PAST: { zh: ['这个时段已经开始或过去', '请换一个时段'], en: ['That time has already started', 'Pick another time'] },
  PAY_METHOD_NOT_ALLOWED: { zh: ['不能用这种方式支付', '请换一种支付方式'], en: ['This payment method cannot be used here', 'Choose another one'] },
  PAY_METHOD_UNAVAILABLE: { zh: ['这种支付方式暂时不可用', '请换一种支付方式'], en: ['This payment method is not available', 'Choose another one'] },
  INSUFFICIENT_BALANCE: { zh: ['会员卡余额不足', '到场馆前台充值，或改为在线支付'], en: ['Not enough balance on the member card', 'Top up at the venue or pay online'] },
  PRICE_CHANGED: { zh: ['价格刚刚变了', '请确认新价格后再提交'], en: ['The price has just changed', 'Check the new price and submit again'] },
  RESCHEDULE_PRICE_MISMATCH: { zh: ['新时段价格不同，不能直接改期', '请取消后重新预订'], en: ['The new time has a different price', 'Cancel and book again'] },
  RESCHEDULE_WINDOW_CLOSED: { zh: ['已过免费取消时间，不能改期', '如有问题请联系场馆'], en: ['Too late to reschedule', 'Contact the venue'] },
  BOOKING_SHARED: { zh: ['这笔预订正在拼场或转让', '不能改期；请先关闭拼场或撤下转让'], en: ['This booking is shared or listed', 'Close sharing or withdraw the listing first'] },
  BOOKING_HAS_JOINERS: { zh: ['已有球友付费加入，现在不能取消', '免费取消时间已过；如有问题请联系场馆'], en: ['Players have paid to join, so it cannot be cancelled now', 'The free time has passed; contact the venue'] },
  SHARE_UNAVAILABLE: { zh: ['这个拼场位置已不可加入', '刷新后看看其他场次'], en: ['That place is no longer open', 'Refresh and pick another'] },
  SHARE_FULL: { zh: ['名额刚刚满了', '看看其他场次'], en: ['It just filled up', 'Try another one'] },
  SHARE_ALREADY_JOINED: { zh: ['你已经加入了这场', '在“我加入的场次”查看'], en: ['You already joined this one', 'See your places'] },
  SHARE_NOT_ELIGIBLE: { zh: ['这笔预订或账号不能进行此操作', '只有未开始的在线或会员卡预订可拼场、转让；需成年人操作'], en: ['This booking or account cannot do that', 'Only upcoming online or card bookings, by an adult'] },
  TRANSFER_UNAVAILABLE: { zh: ['这个转让已不可购买', '刷新后看看其他场次'], en: ['That transfer is gone', 'Refresh and pick another'] },
  ACKNOWLEDGE_REQUIRED: { zh: ['现在退出或取消不退款', '请确认后再操作'], en: ['This will not be refunded now', 'Confirm to continue'] },
  ENROLLMENT_ON_LEAVE: { zh: ['这节课已登记请假', '如要改回请联系场馆'], en: ['This session is recorded as leave', 'Ask the venue to change it'] },
  REFUND_IN_PROGRESS: { zh: ['上一笔退款还在处理中', '稍后刷新查看'], en: ['A refund is still in progress', 'Refresh shortly'] },
  // shop
  LISTING_NOT_FOUND: { zh: ['这件商品已下架', '返回装备页'], en: ['This item is no longer on sale', 'Back to gear'] },
  LISTING_UNAVAILABLE: { zh: ['有商品暂时不能购买', '移出购物车后再结算'], en: ['An item cannot be bought right now', 'Remove it from the cart'] },
  OUT_OF_STOCK: { zh: ['库存不足', '减少数量或换自提点'], en: ['Not enough stock', 'Lower the quantity or change the pickup point'] },
  CART_EMPTY: { zh: ['购物车是空的', '先挑选商品'], en: ['The cart is empty', 'Add something first'] },
  CART_LIMIT: { zh: ['购物车数量超出限制', '减少数量后重试'], en: ['Cart limit reached', 'Lower the quantity'] },
  ADDRESS_NOT_FOUND: { zh: ['找不到这个收货地址', '请重新选择'], en: ['Address not found', 'Choose again'] },
  ADDRESS_LIMIT: { zh: ['收货地址数量已达上限', '先删除一个再添加'], en: ['Too many addresses', 'Delete one first'] },
  MINOR_CANNOT_ORDER: { zh: ['未成年人账号不能下单', '请由监护人账号下单'], en: ['Accounts under 18 cannot order', 'Ask a guardian to order'] },
  SHOP_ORDER_NOT_FOUND: { zh: ['没有找到这个订单', '返回订单列表'], en: ['Order not found', 'Back to orders'] },
  FULFILMENT_STATE_INVALID: { zh: ['订单当前状态不能进行此操作', '刷新页面查看最新状态'], en: ['Not possible in this state', 'Refresh to see it'] },
  RETURN_NOT_FOUND: { zh: ['找不到这条售后申请', '刷新页面'], en: ['Return not found', 'Refresh'] },
  RETURN_WINDOW_CLOSED: { zh: ['已超过 7 天退换期', '如有质量问题请联系客服'], en: ['The 7-day return window has closed', 'Contact support for defects'] },
  RETURN_QUANTITY_EXCEEDED: { zh: ['退换数量超过可退数量', '检查数量和已有申请'], en: ['Too many items for a return', 'Check the quantity and open requests'] },
  EXCHANGE_NOT_ALLOWED: { zh: ['不能换成这件商品', '只能换同款同价'], en: ['Exchange not allowed', 'Only the same product at the same price'] },
  ORDER_NOT_REFUNDABLE: { zh: ['订单当前不能退款', '稍后重试或联系客服'], en: ['This order cannot be refunded now', 'Retry later or contact support'] },
  // stringing
  STRINGING_UNAVAILABLE: { zh: ['该场馆暂时不接穿线', '换一个场馆或稍后再试'], en: ['This venue is not taking stringing orders', 'Try another venue'] },
  TENSION_OUT_OF_RANGE: { zh: ['磅数超出这款线的范围', '按提示范围填写，0.5 磅一档'], en: ['Tension is outside the range for this string', 'Use the range shown, in 0.5 lb steps'] },
  STRINGING_PRICE_CHANGED: { zh: ['穿线价格刚刚变了', '请确认新价格后再提交'], en: ['The stringing price has changed', 'Check the new price'] },
  STRINGING_STATE_INVALID: { zh: ['订单当前状态不能进行此操作', '刷新页面查看最新状态'], en: ['Not possible in this state', 'Refresh to see it'] },
  STRINGING_WORK_STARTED: { zh: ['已经开始穿线，不能取消', '请联系场馆'], en: ['Stringing has started, so it cannot be cancelled', 'Contact the venue'] },
  STRINGING_PAYMENT_IN_PROGRESS: { zh: ['支付正在进行中', '稍后再试'], en: ['A payment is in progress', 'Try again shortly'] },
  GENERIC: { zh: ['出了点问题', '稍后重试'], en: ['Something went wrong', 'Try again shortly'] },
};

/** Codes that must map to a message in both languages (asserted by a test). */
export const REQUIRED_CODES = Object.keys(ERROR_TABLE);

export function errorCopy(code: string | undefined, locale: Locale, vars?: { n?: number }): ErrorCopy {
  const row = (code && ERROR_TABLE[code]) || ERROR_TABLE.GENERIC;
  const [message, hint] = locale === 'en' ? row.en : row.zh;
  if (code === 'TOO_MANY_REQUESTS' && vars?.n && vars.n > 0) {
    return { message, hint: locale === 'en' ? `Retry in ${vars.n}s` : `请 ${vars.n} 秒后再试` };
  }
  return { message, hint };
}

export function envelope(code: string, requestId: string = crypto.randomUUID()) {
  return { error: { code, requestId } };
}

/** Pull `{error:{code,requestId}}` out of an unknown payload. Never returns backend message text. */
export function parseApiError(payload: unknown): ApiError {
  if (typeof payload === 'object' && payload !== null && 'error' in payload) {
    const e = (payload as { error?: unknown }).error;
    if (typeof e === 'object' && e !== null) {
      const { code, requestId, category } = e as Record<string, unknown>;
      return {
        code: typeof code === 'string' ? code : 'GENERIC',
        requestId: typeof requestId === 'string' ? requestId : undefined,
        category: typeof category === 'string' ? category : undefined,
      };
    }
  }
  return { code: 'GENERIC' };
}
