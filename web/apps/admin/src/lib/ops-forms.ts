/** Writes for refunds, shop, venues, feedback and stringing. Same pure-data shape as `forms.ts`. */
import type { LocalizedText } from '@aiyundong/ui';
import { Invalid, bff, form, need, needUuid, optional, t, trimmed, type Field, type Say, type Values } from './forms';
import { formatFen, parseYuan } from './money';

type Method = 'POST' | 'PUT' | 'PATCH';
const MOBILE = /^(?:\+86)?(1\d{10})$/;

function needPhone(v: Values, name: string, say: Say): string {
  const hit = MOBILE.exec(trimmed(v, name).replace(/[\s-]/g, ''));
  if (!hit) throw new Invalid(say('请输入 11 位大陆手机号。', 'Enter an 11-digit mainland mobile number.'));
  return `+86${hit[1]}`;
}
function needInt(v: Values, name: string, label: LocalizedText, say: Say, min: number, max: number): number {
  const text = trimmed(v, name);
  const value = Number(text);
  if (!/^-?\d+$/.test(text) || value < min || value > max) throw new Invalid(say(`${label['zh-CN']}应为 ${min} 到 ${max} 的整数。`, `${label.en} must be a whole number from ${min} to ${max}.`));
  return value;
}
function needFen(v: Values, name: string, label: LocalizedText, say: Say, allowZero = false): number {
  const text = trimmed(v, name);
  const fen = allowZero && /^0(\.0{1,2})?$/.test(text) ? 0 : parseYuan(text);
  if (fen === null || fen > 100_000_000) throw new Invalid(say(`${label['zh-CN']}：请输入金额（元），最多两位小数。`, `${label.en}: enter an amount in CNY with up to 2 decimals.`));
  return fen;
}

/** A button (plus optional fields) on one record: confirm, then one request. */
function act(def: {
  submit: LocalizedText;
  title: LocalizedText;
  consequence: (c: Values, v: Values) => LocalizedText;
  path: (c: Values, v: Values) => string;
  method?: Method;
  fields?: Field[];
  body?: (v: Values, say: Say, c: Values) => unknown;
  initial?: (c: Values) => Values;
  danger?: boolean;
}) {
  return form({
    fields: def.fields ?? [],
    submit: def.submit,
    initial: def.initial,
    build: (v, say, c) => {
      const body = def.body?.(v, say, c);
      const words = def.consequence(c, v);
      return {
        request: { method: def.method ?? 'POST', path: bff(def.path(c, v)), ...(body === undefined ? {} : { body }) },
        title: say(def.title['zh-CN'], def.title.en),
        consequence: say(words['zh-CN'], words.en),
        confirmLabel: say(def.submit['zh-CN'].startsWith('确认') ? def.submit['zh-CN'] : `确认${def.submit['zh-CN']}`, `Confirm: ${def.submit.en.toLowerCase()}`),
        danger: def.danger ?? false,
      };
    },
  });
}

const order = (c: Values) => `admin/shop/orders/${c.id}`;
function orderStep(step: string, zh: string, en: string, zhWhat: string, enWhat: string, danger = false) {
  return act({
    submit: t(zh, en),
    title: t(zh, en),
    consequence: (c) => t(`订单 ${c.orderNo}：${zhWhat}`, `Order ${c.orderNo}: ${enWhat}`),
    path: (c) => `${order(c)}/${step}`,
    danger,
  });
}

const CHECK_LEDGER = t('如结果不明，请先核对库存流水，不要直接重填提交。', 'If the outcome is unclear, check the stock ledger before entering it again.');
const stockFields: Field[] = [
  { name: 'locationId', label: t('库存地点', 'Location'), kind: 'select' },
  { name: 'variantId', label: t('规格编号（variantId）', 'Variant ID') },
];
const NOTE: Field = { name: 'note', label: t('备注', 'Note') };
const variant = t('规格编号', 'Variant ID');
const location = t('库存地点', 'Location');
const quantity = t('数量', 'Quantity');
const price = t('售价（元）', 'Price (CNY)');

function stockAct(path: string, zh: string, en: string, fields: Field[], body: (v: Values, say: Say) => Record<string, unknown>) {
  return act({
    submit: t(zh, en),
    title: t(zh, en),
    consequence: (_c, v) => {
      const n = v.delta ?? v.quantity;
      return t(`规格 ${v.variantId?.trim()}，数量 ${n?.trim()}。库存台账只追加不可删除。${CHECK_LEDGER['zh-CN']}`, `Variant ${v.variantId?.trim()}, quantity ${n?.trim()}. The ledger is append-only. ${CHECK_LEDGER.en}`);
    },
    path: () => `admin/shop/stock/${path}`,
    fields,
    body: (v, say) => body(v, say),
  });
}

const SUPER = (c: Values) => c.superAdmin === 'true';
const tenantField: Field = { name: 'tenantId', label: t('商户编号（tenantId）', 'Venue (tenant) ID'), show: (c) => !c.tenantId };
const tenantOf = (v: Values, c: Values, say: Say) => c.tenantId || needUuid(v, 'tenantId', t('商户编号', 'Tenant ID'), say);
const personFields: Field[] = [
  { name: 'phone', label: t('手机号', 'Mobile number'), placeholder: '13800000000' },
  { name: 'displayName', label: t('姓名', 'Name') },
];

const REASON: Field = { name: 'reason', label: t('原因（最多 200 字）', 'Reason (up to 200 characters)'), kind: 'textarea' };
const reasonOf = (v: Values, say: Say) => need(v, 'reason', t('原因', 'a reason'), say, 200);

export const OPS_FORMS = {
  refundRetry: form({
    fields: [],
    submit: t('立即重试', 'Retry now'),
    build: (_v, say, c) => ({
      request: { method: 'POST', path: bff(`admin/refunds/${c.id}/retry`) },
      title: say('重新发送退款', 'Send this refund again'),
      consequence: say(`订单 ${c.orderNo} 的 ${c.amount} 退款将立即再次发送给支付渠道（同一笔退款，不会重复退）。`, `The ${c.amount} refund of order ${c.orderNo} is sent to the provider again now (the same refund, not a second one).`),
      confirmLabel: say('确认重试', 'Confirm: retry'),
      danger: false,
      report: (data) => {
        const status = (data as { status?: unknown } | null)?.status;
        if (status === 'succeeded') return { tone: 'ok', title: say('退款已到账', 'the refund has settled') };
        if (status === 'failed') return { tone: 'err', title: say('退款失败，请查看错误信息。', 'The refund failed; see the error.') };
        return { tone: 'warn', title: say('已发送，仍在处理中，尚未到账。', 'Sent, still pending: the money has not arrived yet.') };
      },
    }),
  }),

  shopSettings: act({
    submit: t('保存运费', 'Save shipping fees'),
    title: t('修改运费规则', 'Change shipping rules'),
    method: 'PUT',
    path: () => 'admin/shop/settings',
    fields: [
      { name: 'fee', label: t('运费（元）', 'Shipping fee (CNY)') },
      { name: 'threshold', label: t('满额包邮门槛（元）', 'Free shipping from (CNY)') },
    ],
    initial: (c) => ({ fee: c.fee ?? '', threshold: c.threshold ?? '' }),
    consequence: (_c, v) => t(`新订单按此计算：运费 ¥${v.fee}，满 ¥${v.threshold} 包邮。`, `New orders use: fee ¥${v.fee}, free from ¥${v.threshold}.`),
    body: (v, say) => ({
      shippingFeeFen: needFen(v, 'fee', t('运费', 'Fee'), say, true),
      freeShippingThresholdFen: needFen(v, 'threshold', t('包邮门槛', 'Threshold'), say, true),
    }),
  }),

  shopLocationCreate: act({
    submit: t('新建地点', 'Create location'),
    title: t('新建库存地点', 'Create a stock location'),
    path: () => 'admin/shop/locations',
    fields: [
      { name: 'kind', label: t('类型', 'Kind'), kind: 'select', options: [{ value: 'warehouse', label: t('仓库', 'Warehouse') }, { value: 'pickup', label: t('俱乐部自提点', 'Club pickup point') }] },
      { name: 'name', label: t('名称', 'Name') },
      { name: 'tenantLocationId', label: t('场馆地点（自提点必填）', 'Venue location (required for pickup)') },
      { name: 'contactName', label: t('联系人', 'Contact name') },
      { name: 'contactPhone', label: t('联系电话', 'Contact mobile') },
      { name: 'province', label: t('省（仓库必填）', 'Province (required for a warehouse)') },
      { name: 'city', label: t('市（仓库必填）', 'City (required for a warehouse)') },
      { name: 'district', label: t('区（仓库必填）', 'District (required for a warehouse)') },
      { name: 'addressLine', label: t('详细地址（仓库必填）', 'Street address (required for a warehouse)') },
      { name: 'priority', label: t('优先级（0–1000，越小越优先；选填）', 'Priority (0 to 1000, lower first; optional)') },
    ],
    consequence: (_c, v) => t(`新建「${v.name?.trim()}」。`, `Create "${v.name?.trim()}".`),
    body: (v, say) => {
      const pickup = v.kind === 'pickup';
      return {
        kind: pickup ? 'pickup' : 'warehouse',
        name: need(v, 'name', t('名称', 'a name'), say, 80),
        // picked from the list: an empty pick is asked for by name, anything else must still be an id
        ...(pickup ? (need(v, 'tenantLocationId', t('场馆地点', 'a venue location'), say, 64), { tenantLocationId: needUuid(v, 'tenantLocationId', t('场馆地点', 'The venue location'), say) }) : {}),
        contactName: need(v, 'contactName', t('联系人', 'a contact name'), say, 40),
        contactPhone: needPhone(v, 'contactPhone', say),
        ...(pickup
          ? {}
          : {
              province: need(v, 'province', t('省', 'a province'), say, 20),
              city: need(v, 'city', t('市', 'a city'), say, 20),
              district: need(v, 'district', t('区', 'a district'), say, 20),
              addressLine: need(v, 'addressLine', t('详细地址', 'a street address'), say, 200),
            }),
        ...(trimmed(v, 'priority') ? { priority: needInt(v, 'priority', t('优先级', 'Priority'), say, 0, 1000) } : {}),
      };
    },
  }),

  shopLocationPatch: act({
    submit: t('保存修改', 'Save changes'),
    title: t('修改库存地点', 'Change the location'),
    method: 'PATCH',
    path: (c) => `admin/shop/locations/${c.id}`,
    fields: [
      { name: 'name', label: t('名称', 'Name') },
      { name: 'priority', label: t('优先级（选填）', 'Priority (optional)') },
      { name: 'contactName', label: t('联系人（选填，留空不改）', 'Contact name (blank keeps it)') },
      { name: 'contactPhone', label: t('联系电话（选填，留空不改）', 'Contact mobile (blank keeps it)') },
      { name: 'active', label: t('启用', 'Active'), kind: 'checkbox' },
    ],
    initial: (c) => ({ name: c.name ?? '', active: c.active ?? 'true' }),
    consequence: (c, v) =>
      v.active === 'true' ? t(`保存「${c.name}」的修改。`, `Save changes to "${c.name}".`) : t(`「${c.name}」将停用，不再用于新订单。`, `"${c.name}" is switched off and takes no new orders.`),
    body: (v, say) => ({
      name: need(v, 'name', t('名称', 'a name'), say, 80),
      active: v.active === 'true',
      ...optional('contactName', trimmed(v, 'contactName')),
      ...(trimmed(v, 'contactPhone') ? { contactPhone: needPhone(v, 'contactPhone', say) } : {}),
      ...(trimmed(v, 'priority') ? { priority: needInt(v, 'priority', t('优先级', 'Priority'), say, 0, 1000) } : {}),
    }),
  }),

  shopListingCreate: act({
    submit: t('新建上架草稿', 'Create draft listing'),
    title: t('新建上架草稿', 'Create a draft listing'),
    path: () => 'admin/shop/listings',
    fields: [{ name: 'variantId', label: variant }, { name: 'price', label: price }],
    consequence: (_c, v) => t(`以 ¥${v.price} 为规格 ${v.variantId?.trim()} 建草稿，发布后才对外销售。`, `Draft variant ${v.variantId?.trim()} at ¥${v.price}. It sells only after publishing.`),
    body: (v, say) => ({ variantId: needUuid(v, 'variantId', variant, say), priceFen: needFen(v, 'price', price, say) }),
  }),

  shopListingPrice: act({
    submit: t('改价', 'Change price'),
    title: t('修改售价', 'Change the price'),
    method: 'PATCH',
    path: (c) => `admin/shop/listings/${c.id}`,
    fields: [{ name: 'price', label: price }],
    consequence: (c, v) => t(`${c.name} 的售价改为 ¥${v.price}。`, `${c.name} is priced at ¥${v.price}.`),
    body: (v, say) => ({ priceFen: needFen(v, 'price', price, say) }),
  }),

  shopPublish: act({
    submit: t('发布', 'Publish'),
    title: t('发布商品', 'Publish the listing'),
    path: (c) => `admin/shop/listings/${c.id}/publish`,
    consequence: (c) => t(`${c.name} 将以 ${c.price} 对用户销售。`, `${c.name} goes on sale to players at ${c.price}.`),
  }),
  shopUnpublish: act({
    submit: t('下架', 'Unpublish'),
    title: t('下架商品', 'Unpublish the listing'),
    path: (c) => `admin/shop/listings/${c.id}/unpublish`,
    consequence: (c) => t(`${c.name} 将停止销售。`, `${c.name} stops selling.`),
    danger: true,
  }),

  shopReceipt: stockAct('receipts', '入库', 'Receive stock', [...stockFields, { name: 'quantity', label: quantity }, NOTE], (v, say) => ({
    locationId: needUuid(v, 'locationId', location, say),
    variantId: needUuid(v, 'variantId', variant, say),
    quantity: needInt(v, 'quantity', quantity, say, 1, 100_000),
    ...optional('note', trimmed(v, 'note')),
  })),
  shopAdjust: stockAct('adjustments', '盘点调整', 'Adjust stock', [...stockFields, { name: 'delta', label: t('增减数量（可为负）', 'Change (may be negative)') }, { name: 'note', label: t('调整原因', 'Reason') }], (v, say) => {
    const delta = needInt(v, 'delta', t('增减数量', 'Change'), say, -100_000, 100_000);
    if (delta === 0) throw new Invalid(say('增减数量不能为 0。', 'The change cannot be 0.'));
    return { locationId: needUuid(v, 'locationId', location, say), variantId: needUuid(v, 'variantId', variant, say), delta, note: need(v, 'note', t('调整原因', 'a reason'), say) };
  }),
  shopTransfer: stockAct(
    'transfers',
    '调拨',
    'Transfer stock',
    [{ name: 'fromLocationId', label: t('调出地点', 'From'), kind: 'select' }, { name: 'toLocationId', label: t('调入地点', 'To'), kind: 'select' }, stockFields[1]!, { name: 'quantity', label: quantity }, NOTE],
    (v, say) => {
      const fromLocationId = needUuid(v, 'fromLocationId', t('调出地点', 'From'), say);
      const toLocationId = needUuid(v, 'toLocationId', t('调入地点', 'To'), say);
      if (fromLocationId === toLocationId) throw new Invalid(say('调出和调入地点不能相同。', 'Pick two different locations.'));
      return { variantId: needUuid(v, 'variantId', variant, say), fromLocationId, toLocationId, quantity: needInt(v, 'quantity', quantity, say, 1, 100_000), ...optional('note', trimmed(v, 'note')) };
    },
  ),

  shopPick: orderStep('pick', '开始拣货', 'Start picking', '进入拣货。', 'picking starts.'),
  shopShip: orderStep('ship', '发货', 'Ship', '交给快递并通知用户。', 'handed to the courier; the buyer is told.'),
  shopReady: orderStep('ready', '备货完成', 'Ready for pickup', '通知用户凭取货码自提。', 'the buyer is told to collect with the pickup code.'),
  shopDeliver: orderStep('deliver', '确认送达', 'Mark delivered', '记为已送达，退货期开始计算。', 'recorded as arrived; the return window starts.'),
  shopCancel: orderStep('cancel', '取消订单', 'Cancel order', '取消并原路退款（如已支付）。无法撤销。', 'cancelled and refunded if paid. This cannot be undone.', true),
  shopCollect: act({
    submit: t('核销取货', 'Hand over'),
    title: t('凭码取货', 'Hand over against the code'),
    path: (c) => `${order(c)}/collect`,
    fields: [{ name: 'pickupCode', label: t('取货码', 'Pickup code') }],
    consequence: (c) => t(`订单 ${c.orderNo}：确认货物已交给出示取货码的人。`, `Order ${c.orderNo}: the goods are handed to the person showing this code.`),
    body: (v, say) => ({ pickupCode: need(v, 'pickupCode', t('取货码', 'the pickup code'), say, 16) }),
  }),

  shopReturnReceive: act({
    submit: t('确认收到退货', 'Mark received'),
    title: t('确认收到退货', 'Book the goods as arrived'),
    path: (c) => `admin/shop/returns/${c.id}/receive`,
    consequence: () => t('记为已收到，之后进行验货。', 'Recorded as arrived; inspection comes next.'),
  }),
  shopReturnFinish: act({
    submit: t('继续处理退款', 'Continue refund'),
    title: t('继续处理已批准的退款', 'Continue the approved refund'),
    path: (c) => `admin/shop/returns/${c.id}/inspect`,
    body: () => ({ outcome: 'accept' }),
    consequence: () => t('沿用已批准的退款决定，不会重复入库。请在退款记录中核实到账状态。', 'Keep the approved decision without restocking again. Verify settlement in the refund ledger.'),
    danger: true,
  }),
  shopReturnInspect: act({
    submit: t('提交验货结果', 'Submit inspection'),
    title: t('验货处理', 'Decide the return'),
    path: (c) => `admin/shop/returns/${c.id}/inspect`,
    fields: [
      {
        name: 'outcome',
        label: t('结果', 'Outcome'),
        kind: 'select',
        options: [
          { value: 'accept', label: t('通过（退货退款 / 创建换货订单）', 'Accept (refund or create replacement)') },
          { value: 'refund', label: t('换货改为退款', 'Refund instead of exchanging'), show: (c) => c.kind === 'exchange' },
          { value: 'reject', label: t('驳回', 'Reject'), show: (c) => c.status !== 'refunding' },
        ],
      },
      { name: 'restock', label: t('退回商品重新入库', 'Put the goods back into stock'), kind: 'checkbox' },
      { name: 'platformFault', label: t('平台责任（质量问题或发错货，退还原运费）', 'Our fault (defective or wrong item; outbound shipping is refunded)'), kind: 'checkbox' },
      { name: 'rejectReason', label: t('驳回原因（驳回时必填）', 'Rejection reason (required to reject)'), kind: 'textarea' },
    ],
    initial: () => ({ restock: 'true', outcome: 'accept' }),
    danger: true,
    consequence: (c, v) =>
      v.outcome === 'reject'
        ? t('驳回后用户会收到原因，不退款。', 'The buyer is told why; no money goes back.')
        : v.outcome === 'accept' && c.kind === 'exchange'
          ? t('通过换货：生成换出订单。', 'Accept the exchange: a replacement order is created.')
          : t('将向用户原路退款。款项发出后无法撤销。', 'The buyer is refunded. This cannot be undone once sent.'),
    body: (v, say) =>
      v.outcome === 'reject'
        ? { outcome: 'reject', rejectReason: need(v, 'rejectReason', t('驳回原因', 'a rejection reason'), say, 500) }
        : { outcome: v.outcome === 'refund' ? 'refund' : 'accept', restock: v.restock === 'true', platformFault: v.platformFault === 'true' },
  }),

  venueCreate: act({
    submit: t('创建场馆', 'Create venue'),
    title: t('代建场馆', 'Create a venue for its owner'),
    path: () => 'admin/venues',
    fields: [
      { name: 'type', label: t('类型', 'Type'), kind: 'select', options: [{ value: 'venue', label: t('场馆', 'Venue') }, { value: 'club', label: t('俱乐部', 'Club') }] },
      { name: 'displayName', label: t('对外名称', 'Display name') },
      { name: 'legalName', label: t('主体名称', 'Legal name') },
      { name: 'ownerPhone', label: t('店主手机号', 'Owner mobile') },
      { name: 'ownerName', label: t('店主姓名（选填）', 'Owner name (optional)') },
      { name: 'locationName', label: t('门店名称', 'Location name') },
      { name: 'addressLine', label: t('门店地址', 'Address') },
      { name: 'cityCode', label: t('城市代码（选填）', 'City code (optional)') },
      { name: 'districtCode', label: t('区县代码（选填）', 'District code (optional)') },
      { name: 'uscc', label: t('统一社会信用代码', 'Unified social credit code') },
      { name: 'legalRepresentativeName', label: t('法定代表人', 'Legal representative') },
      { name: 'contactPhone', label: t('联系电话', 'Contact mobile') },
      { name: 'bankAccountName', label: t('对公账户户名', 'Bank account name') },
      { name: 'offlineVerificationNote', label: t('线下核验说明（填写即直接认证，10–500 字）', 'Offline verification note (filling it verifies the venue; 10 to 500 characters)'), kind: 'textarea', show: SUPER },
    ],
    consequence: (c, v) => {
      const verified = SUPER(c) && Boolean(v.offlineVerificationNote?.trim());
      return t(
        `为 ${v.ownerPhone?.trim()} 创建「${v.displayName?.trim()}」，${verified ? '并跳过营业执照直接认证（记入审计）' : '状态为草稿'}。`,
        `Create "${v.displayName?.trim()}" for ${v.ownerPhone?.trim()}, ${verified ? 'verified without a licence image (audited)' : 'as a draft'}.`,
      );
    },
    body: (v, say, c) => {
      const note = SUPER(c) ? trimmed(v, 'offlineVerificationNote') : '';
      if (note && (note.length < 10 || note.length > 500)) throw new Invalid(say('核验说明需 10–500 字。', 'The note needs 10 to 500 characters.'));
      if (note && ['uscc', 'legalRepresentativeName', 'contactPhone', 'bankAccountName'].some((k) => !trimmed(v, k))) {
        throw new Invalid(say('直接认证需填写信用代码、法定代表人、联系电话和对公账户户名。', 'Verifying needs the credit code, legal representative, contact mobile and bank account name.'));
      }
      return {
        type: v.type === 'club' ? 'club' : 'venue',
        displayName: need(v, 'displayName', t('对外名称', 'a display name'), say, 80),
        legalName: need(v, 'legalName', t('主体名称', 'a legal name'), say, 120),
        ownerPhone: needPhone(v, 'ownerPhone', say),
        ...optional('ownerName', trimmed(v, 'ownerName')),
        location: {
          name: need(v, 'locationName', t('门店名称', 'a location name'), say, 80),
          addressLine: need(v, 'addressLine', t('门店地址', 'an address'), say, 200),
          ...optional('cityCode', trimmed(v, 'cityCode')),
          ...optional('districtCode', trimmed(v, 'districtCode')),
        },
        ...optional('uscc', trimmed(v, 'uscc')),
        ...optional('legalRepresentativeName', trimmed(v, 'legalRepresentativeName')),
        ...(trimmed(v, 'contactPhone') ? { contactPhone: needPhone(v, 'contactPhone', say) } : {}),
        ...optional('bankAccountName', trimmed(v, 'bankAccountName')),
        ...optional('offlineVerificationNote', note),
      };
    },
  }),

  venueStaff: act({
    submit: t('添加员工', 'Add staff'),
    title: t('添加员工账号', 'Add a staff account'),
    path: (c, v) => `admin/venues/${c.tenantId || v.tenantId?.trim()}/staff`,
    fields: [
      tenantField,
      ...personFields,
      {
        name: 'role',
        label: t('角色', 'Role'),
        kind: 'select',
        options: [
          { value: 'front_desk', label: t('前台', 'Front desk') },
          { value: 'manager', label: t('经理', 'Manager') },
          { value: 'coach', label: t('教练', 'Coach') },
          { value: 'owner', label: t('店主', 'Owner'), show: SUPER },
        ],
      },
    ],
    consequence: (_c, v) => t(`${v.displayName?.trim()}（${v.phone?.trim()}）将能以该身份登录商户端。`, `${v.displayName?.trim()} (${v.phone?.trim()}) can sign in to the merchant console in this role.`),
    body: (v, say, c) => (tenantOf(v, c, say), { phone: needPhone(v, 'phone', say), displayName: need(v, 'displayName', t('姓名', 'a name'), say, 40), role: v.role ?? 'front_desk' }),
  }),

  venueCoach: act({
    submit: t('添加教练', 'Add coach'),
    title: t('添加教练账号与可预约资料', 'Add a coach account and bookable profile'),
    path: (c, v) => `admin/venues/${c.tenantId || v.tenantId?.trim()}/coaches`,
    fields: [
      tenantField,
      ...personFields,
      { name: 'sportId', label: t('项目', 'Sport'), kind: 'select', options: [{ value: 'badminton', label: t('羽毛球', 'Badminton') }, { value: 'fencing', label: t('击剑', 'Fencing') }] },
      { name: 'credential', label: t('资质', 'Credential') },
      { name: 'years', label: t('执教年限', 'Years of experience') },
      { name: 'rate', label: t('每小时价格（元）', 'Hourly rate (CNY)') },
      { name: 'districtLabel', label: t('授课区域', 'District') },
    ],
    consequence: (_c, v) => t(`${v.displayName?.trim()}（${v.phone?.trim()}）将成为该场馆的可预约教练，每小时 ¥${v.rate}。`, `${v.displayName?.trim()} (${v.phone?.trim()}) becomes a bookable coach here at ¥${v.rate} an hour.`),
    body: (v, say, c) => (tenantOf(v, c, say), {
      phone: needPhone(v, 'phone', say),
      displayName: need(v, 'displayName', t('姓名', 'a name'), say, 40),
      sportId: v.sportId ?? 'badminton',
      credential: need(v, 'credential', t('资质', 'a credential'), say, 120),
      yearsExperience: needInt(v, 'years', t('执教年限', 'Years'), say, 0, 80),
      hourlyRateFen: needFen(v, 'rate', t('每小时价格', 'Hourly rate'), say),
      districtLabel: need(v, 'districtLabel', t('授课区域', 'a district'), say, 40),
    }),
  }),

  feedbackStatus: act({
    submit: t('更新状态', 'Update status'),
    title: t('更新反馈状态', 'Move the feedback'),
    method: 'PATCH',
    path: (c) => `admin/feedback/${c.id}`,
    fields: [
      {
        name: 'status',
        label: t('状态', 'Status'),
        kind: 'select',
        options: [
          { value: 'new', label: t('新反馈', 'New') },
          { value: 'in_progress', label: t('处理中', 'In progress') },
          { value: 'resolved', label: t('已解决', 'Resolved') },
          { value: 'closed', label: t('已关闭', 'Closed') },
        ],
      },
    ],
    initial: (c) => ({ status: c.status ?? 'new' }),
    consequence: () => t('更改处理状态（记入审计）。', 'Change the handling status (audited).'),
    body: (v) => ({ status: v.status }),
  }),

  stringingSuspend: act({
    submit: t('暂停接单', 'Suspend'),
    title: t('暂停穿线接单', 'Suspend new stringing orders'),
    path: (c) => `admin/stringing/venues/${c.id}/suspension`,
    fields: [REASON],
    danger: true,
    consequence: (c) => t(`「${c.name}」将不能接新的穿线订单。`, `"${c.name}" takes no new stringing orders.`),
    body: (v, say) => ({ suspended: true, reason: reasonOf(v, say) }),
  }),
  stringingRestore: act({
    submit: t('恢复接单', 'Restore'),
    title: t('恢复穿线接单', 'Allow new stringing orders'),
    path: (c) => `admin/stringing/venues/${c.id}/suspension`,
    fields: [REASON],
    consequence: (c) => t(`「${c.name}」可再次接穿线订单。`, `"${c.name}" takes orders again.`),
    body: (v, say) => ({ suspended: false, reason: reasonOf(v, say) }),
  }),
  stringingCancel: act({
    submit: t('取消并全额退款', 'Cancel and refund'),
    title: t('平台取消穿线订单', 'Cancel the stringing order'),
    path: (c) => `admin/stringing/orders/${c.id}/cancel`,
    fields: [REASON],
    danger: true,
    consequence: (c) => t(`${c.name}（${formatFen(Number(c.totalFen))}）将被取消并全额退款。无法撤销。`, `${c.name} (${formatFen(Number(c.totalFen))}) is cancelled with a full refund. This cannot be undone.`),
    body: (v, say) => ({ reason: reasonOf(v, say) }),
  }),
};

export type OpsFormId = keyof typeof OPS_FORMS;
