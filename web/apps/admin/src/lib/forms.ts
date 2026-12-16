/**
 * Every admin write is described here as pure data: fields, validation, the exact request and the
 * confirm wording. Components only render these, so each action is unit-testable without executing it.
 */
import type { Locale, LocalizedText } from '@aiyundong/ui';
import type { ApiRequest } from './auth-client';
import { formatFen, parseYuan } from './money';
import { bumpPatch, isHigherVersion, parseJsonObject, unsupportedKeyword } from './sport-schema';

export type Field = {
  name: string;
  label: LocalizedText;
  kind?: 'text' | 'textarea' | 'code' | 'checkbox' | 'select' | 'datetime';
  options?: Array<Option>;
  placeholder?: string;
  /** Cosmetic: leave the field out for this context (role or prefilled id). */
  show?: (context: Values) => boolean;
};
export type Option = { value: string; label: LocalizedText; show?: (context: Values) => boolean };
export type Values = Record<string, string>;
export type Plan = {
  request: ApiRequest;
  title: string;
  consequence: string;
  confirmLabel: string;
  danger: boolean;
  /** Money action: guarded by the refund lock. */
  refund?: { orderId: string; amountFen: number };
  /** How to word the backend's answer when "done" would say too much. */
  report?: (data: unknown) => { tone: 'ok' | 'warn' | 'err'; title: string };
  /** A statement the admin must tick before the confirm button works. */
  acknowledge?: string;
};
export type Built = { ok: true; plan: Plan } | { ok: false; error: string };
export type FormDef = {
  fields: Field[];
  submit: LocalizedText;
  initial: (context: Values) => Values;
  build: (values: Values, locale: Locale, context: Values) => Built;
};

export const t = (zh: string, en: string): LocalizedText => ({ 'zh-CN': zh, en });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID.test(value.trim());
export const bff = (path: string) => `/api/bff/${path}`;
export const trimmed = (values: Values, name: string) => (values[name] ?? '').trim();

export class Invalid extends Error {}

export function form(def: {
  fields: Field[];
  submit: LocalizedText;
  initial?: (context: Values) => Values;
  build: (values: Values, say: (zh: string, en: string) => string, context: Values) => Plan;
}): FormDef {
  return {
    fields: def.fields,
    submit: def.submit,
    initial: (context) => ({
      ...Object.fromEntries(def.fields.map((f) => [f.name, f.options?.[0]?.value ?? ''])),
      ...def.initial?.(context),
    }),
    build: (values, locale, context) => {
      const say = (zh: string, en: string) => (locale === 'en' ? en : zh);
      try {
        return { ok: true, plan: def.build(values, say, context) };
      } catch (error) {
        if (error instanceof Invalid) return { ok: false, error: error.message };
        throw error;
      }
    },
  };
}

export type Say = (zh: string, en: string) => string;
/** Result changes need 4 to 200 characters (backend `rankings.dto.ts`). */
function needRatingReason(values: Values, say: Say): string {
  const value = trimmed(values, 'reason');
  if (value.length < 4 || value.length > 200) throw new Invalid(say('原因需 4–200 个字。', 'The reason needs 4 to 200 characters.'));
  return value;
}
export function need(values: Values, name: string, label: LocalizedText, say: Say, max = 200): string {
  const value = trimmed(values, name);
  if (!value || value.length > max) {
    throw new Invalid(say(`请填写${label['zh-CN']}（最多 ${max} 字）。`, `Enter ${label.en} (up to ${max} characters).`));
  }
  return value;
}
export function needUuid(values: Values, name: string, label: LocalizedText, say: Say): string {
  const value = trimmed(values, name);
  if (!UUID.test(value)) throw new Invalid(say(`${label['zh-CN']}应为 UUID 格式。`, `${label.en} must be a UUID.`));
  return value;
}
function needJson(values: Values, name: string, label: LocalizedText, say: Say) {
  const value = parseJsonObject(values[name] ?? '');
  if (!value) throw new Invalid(say(`${label['zh-CN']}不是有效的 JSON 对象。`, `${label.en} is not a valid JSON object.`));
  return value;
}
export const optional = (key: string, value: string) => (value ? { [key]: value } : {});

const F = {
  orderId: t('订单编号', 'Order ID'),
  productId: t('产品编号', 'Product ID'),
  schemaId: t('字段定义编号', 'Schema ID'),
  categoryId: t('品类编号', 'Category ID'),
  brandId: t('品牌编号', 'Brand ID'),
  sportId: t('运动项目', 'Sport'),
  nameZh: t('中文名', 'Chinese name'),
  nameEn: t('英文名', 'English name'),
};
const gear = 'gear-catalog/admin';
const GEAR_PUBLIC = (zh: string, en: string, id: string) => [`${zh} ${id}：球友端和其他应用会立即看到，且没有撤回接口。`, `${en} ${id}: players and other apps see it at once; there is no undo.`] as const;

export const REASONS = [
  { value: 'customer_request', label: t('用户申请', 'Customer request') },
  { value: 'duplicate_payment', label: t('重复支付', 'Duplicate payment') },
  { value: 'service_unavailable', label: t('服务无法提供', 'Service unavailable') },
  { value: 'other', label: t('其他', 'Other') },
];

const clubTarget = (c: Values, say: Say) => ({
  path: c.target === 'venue' ? `admin/clubs/venues/${c.id}` : `admin/clubs/${c.id}`,
  noun: c.target === 'venue' ? say('场馆', 'venue') : say('俱乐部', 'club'),
  which: c.name ? say(`「${c.name}」`, `"${c.name}"`) : say(`编号 ${c.id}`, `ID ${c.id}`),
});
const REASON: Field = { name: 'reason', label: t('原因（2–200 字）', 'Reason (2 to 200 characters)'), kind: 'textarea' };
function needReason(v: Values, say: Say): string {
  const value = trimmed(v, 'reason');
  if (value.length < 2 || value.length > 200) throw new Invalid(say('请填写原因（2–200 字）。', 'Enter a reason of 2 to 200 characters.'));
  return value;
}

export const FORMS = {
  clubHide: form({
    fields: [REASON],
    submit: t('下架', 'Hide'),
    build: (v, say, c) => {
      const reason = needReason(v, say);
      const { path, noun, which } = clubTarget(c, say);
      return {
        request: { method: 'POST', path: bff(`${path}/hide`), body: { reason } },
        title: say(`下架${noun}`, `Hide ${noun}`),
        consequence:
          c.target === 'venue'
            ? say(`${which}会立即从用户端消失，商户无法自行恢复。`, `${which} leaves the player site at once. The merchant cannot bring it back.`)
            : say(`${which}及其全部场馆页会立即从用户端消失，商户无法自行恢复。`, `${which} and all its venue pages leave the player site at once. The merchant cannot bring them back.`),
        confirmLabel: say('确认下架', 'Confirm: hide'),
        danger: true,
      };
    },
  }),

  eventHide: form({
    fields: [REASON],
    submit: t('下架', 'Hide'),
    build: (v, say, c) => {
      const reason = needReason(v, say);
      const which = say(`「${c.name}」`, `"${c.name}"`);
      return {
        request: { method: 'POST', path: bff(`admin/events/${c.id}/hide`), body: { reason } },
        title: say('下架并取消活动', 'Hide and cancel the event'),
        consequence: say(
          `${which}会从用户端消失；尚未结束的活动会被取消，所有报名作废并通知本人，已支付的报名费全额原路退款。待处理的举报一并结案。此操作无法撤销。`,
          `${which} leaves the player site. If still live it is cancelled, every signup ends, players are told and paid fees are refunded in full. Open reports are closed. This cannot be undone.`,
        ),
        confirmLabel: say('确认下架', 'Confirm: hide'),
        danger: true,
      };
    },
  }),

  matchCorrect: form({
    fields: [
      {
        name: 'outcome',
        label: t('结果类型', 'Outcome'),
        kind: 'select',
        options: [
          { value: 'played', label: t('正常完赛', 'Played') },
          { value: 'walkover', label: t('弃权', 'Walkover') },
          { value: 'retired', label: t('中途退赛', 'Retired') },
        ],
      },
      {
        name: 'winner',
        label: t('胜方', 'Winner'),
        kind: 'select',
        options: [
          { value: 'a', label: t('A 方', 'Side A') },
          { value: 'b', label: t('B 方', 'Side B') },
        ],
      },
      { name: 'scores', label: t('比分（每局 A:B，空格分隔）', 'Scores (A:B per game, space separated)'), placeholder: '21:15 21:18' },
      { name: 'roundLabel', label: t('轮次（选填）', 'Round (optional)') },
      { name: 'reason', label: t('更正原因', 'Reason'), kind: 'textarea' },
    ],
    submit: t('核对更正', 'Review correction'),
    initial: (c) => ({ outcome: c.outcome ?? 'played', winner: c.winner ?? 'a', scores: c.scores ?? '', roundLabel: c.roundLabel ?? '' }),
    build: (v, say, c) => {
      const reason = needRatingReason(v, say);
      const outcome = trimmed(v, 'outcome');
      const parts = outcome === 'walkover' ? [] : trimmed(v, 'scores').split(/\s+/).filter(Boolean);
      if (parts.length > 3 || parts.some((p) => !/^\d{1,2}:\d{1,2}$/.test(p))) throw new Invalid(say('比分格式如 21:15 21:18，最多三局。', 'Write scores like 21:15 21:18, at most 3 games.'));
      const scores = parts.map((p) => p.split(':').map(Number));
      const winner = trimmed(v, 'winner');
      return {
        request: {
          method: 'PUT',
          path: bff(`admin/rankings/matches/${c.matchId}`),
          body: {
            version: Number(c.version),
            reason,
            divisionId: c.divisionId || null,
            discipline: c.discipline,
            roundLabel: trimmed(v, 'roundLabel'),
            playedAt: c.playedAt,
            sideA: (c.sideA ?? '').split(','),
            sideB: (c.sideB ?? '').split(','),
            outcome,
            winner,
            scores,
          },
        },
        title: say('更正比赛成绩', 'Correct the result'),
        consequence: say(
          `${c.name}：胜方 ${winner.toUpperCase()}，比分 ${parts.join(' ') || '—'}。旧版本留存记录，该项目的积分与排行按时间顺序重新计算。`,
          `${c.name}: side ${winner.toUpperCase()} wins, ${parts.join(' ') || '—'}. The old version is kept; ratings and rankings of this discipline are recalculated.`,
        ),
        confirmLabel: say('确认更正', 'Confirm: correct'),
        danger: true,
      };
    },
  }),

  matchVoid: form({
    fields: [{ name: 'reason', label: t('作废原因', 'Reason'), kind: 'textarea' }],
    submit: t('核对作废', 'Review void'),
    build: (v, say, c) => ({
      request: { method: 'POST', path: bff(`admin/rankings/matches/${c.matchId}/void`), body: { version: Number(c.version), reason: needRatingReason(v, say) } },
      title: say('作废比赛成绩', 'Void the result'),
      consequence: say(`${c.name} 不再计分，相关积分与排行将重新计算。此操作无法撤销。`, `${c.name} no longer counts and ratings are recalculated. This cannot be undone.`),
      confirmLabel: say('确认作废', 'Confirm: void'),
      danger: true,
    }),
  }),

  ratingReplay: form({
    fields: [
      {
        name: 'partition',
        label: t('项目', 'Sport and discipline'),
        kind: 'select',
        options: [
          { value: 'badminton:singles', label: t('羽毛球单打', 'Badminton singles') },
          { value: 'badminton:doubles', label: t('羽毛球双打', 'Badminton doubles') },
          { value: 'fencing:singles', label: t('击剑', 'Fencing') },
        ],
      },
      { name: 'reason', label: t('重算原因', 'Reason'), kind: 'textarea' },
    ],
    submit: t('核对重算', 'Review replay'),
    build: (v, say) => {
      const reason = needRatingReason(v, say);
      const [sport, discipline] = trimmed(v, 'partition').split(':');
      return {
        request: { method: 'POST', path: bff('admin/rankings/replay'), body: { sport, discipline, reason } },
        title: say('重算积分', 'Replay ratings'),
        consequence: say(`将按全部有效比赛从头重算 ${sport} ${discipline} 的积分，所有相关选手的积分与排行可能改变。`, `Every ${sport} ${discipline} rating is rebuilt from the recorded matches; ratings and rankings may change.`),
        confirmLabel: say('确认重算', 'Confirm: replay'),
        danger: true,
        acknowledge: say('我确认要改写该项目的全部积分。', 'I want to rewrite every rating of this discipline.'),
      };
    },
  }),

  clubRestore: form({
    fields: [REASON],
    submit: t('恢复', 'Restore'),
    build: (v, say, c) => {
      const reason = needReason(v, say);
      const { path, noun, which } = clubTarget(c, say);
      return {
        request: { method: 'POST', path: bff(`${path}/restore`), body: { reason } },
        title: say(`恢复${noun}`, `Restore ${noun}`),
        consequence: say(`${which}将回到被下架前的状态；原来已发布的会重新对所有人可见。`, `${which} returns to its earlier state; if it was published, everyone can see it again.`),
        confirmLabel: say('确认恢复', 'Confirm: restore'),
        danger: false,
      };
    },
  }),

  clubDecision: form({
    fields: [
      {
        name: 'decision',
        label: t('审核结果', 'Decision'),
        kind: 'select',
        options: [
          { value: 'approve', label: t('通过', 'Approve') },
          { value: 'reject', label: t('驳回', 'Reject') },
        ],
      },
      REASON,
    ],
    submit: t('提交审核', 'Review decision'),
    build: (v, say, c) => {
      const reason = needReason(v, say);
      const decision = v.decision === 'reject' ? 'reject' : 'approve';
      return {
        request: { method: 'POST', path: bff(`admin/clubs/moderation-queue/${c.type}/${c.id}/decision`), body: { decision, submissionId: c.submissionId, reason } },
        title: decision === 'approve' ? say('通过新文字', 'Approve the new text') : say('驳回新文字', 'Reject the new text'),
        consequence:
          decision === 'approve'
            ? say('新文字会替换现在公开的内容。', 'The new text replaces what is public now.')
            : say('公开内容保持不变，新文字被丢弃。', 'The public copy stays as it is; the new text is discarded.'),
        confirmLabel: decision === 'approve' ? say('确认通过', 'Confirm: approve') : say('确认驳回', 'Confirm: reject'),
        danger: decision === 'reject',
      };
    },
  }),

  refund: form({
    fields: [
      { name: 'orderId', label: F.orderId, placeholder: '00000000-0000-0000-0000-000000000000' },
      { name: 'lineId', label: t('订单明细编号（选填；订单有多个明细且非全额退款时必填）', 'Order line ID (optional; required for a part refund of an order with several lines)') },
      { name: 'amount', label: t('退款金额（元）', 'Amount (CNY)'), placeholder: '0.00' },
      { name: 'reasonCode', label: t('原因类型', 'Reason'), kind: 'select', options: REASONS },
      { name: 'reasonText', label: t('原因说明', 'Details'), kind: 'textarea' },
    ],
    submit: t('核对并退款', 'Review refund'),
    initial: (c) => ({ orderId: c.orderId ?? '', lineId: c.lineId ?? '' }),
    build: (v, say) => {
      const orderId = needUuid(v, 'orderId', F.orderId, say);
      const lineId = trimmed(v, 'lineId') ? needUuid(v, 'lineId', t('订单明细编号', 'Order line ID'), say) : '';
      const amountFen = parseYuan(v.amount ?? '');
      if (amountFen === null) throw new Invalid(say('请输入大于 0 的金额，最多两位小数。', 'Enter an amount above 0 with up to 2 decimals.'));
      const reasonText = need(v, 'reasonText', t('原因说明', 'details'), say, 500);
      return {
        request: { method: 'POST', path: bff(`admin/orders/${orderId}/refunds`), body: { amountFen, reasonCode: need(v, 'reasonCode', t('原因类型', 'a reason'), say, 64), reasonText, ...optional('lineId', lineId) } },
        title: say(`退款 ${formatFen(amountFen)}`, `Refund ${formatFen(amountFen)}`),
        consequence: say(`将向订单 ${orderId} 的付款方退回 ${formatFen(amountFen)}。退款一旦发起无法撤销。`, `${formatFen(amountFen)} goes back to the payer of order ${orderId}. A refund cannot be undone.`),
        confirmLabel: say(`确认退款 ${formatFen(amountFen)}`, `Refund ${formatFen(amountFen)}`),
        danger: true,
        refund: { orderId, amountFen },
        report: (data) =>
          (data as { processing?: unknown } | null)?.processing === true
            ? { tone: 'warn', title: say(`退款处理中：支付渠道已受理 ${formatFen(amountFen)}，款项尚未到账。请在下方退款列表跟踪。`, `Processing: the provider accepted ${formatFen(amountFen)}; the money has not reached the buyer yet. Track it in the list below.`) }
            : { tone: 'ok', title: say(`后端实际退款 ${formatFen(amountFen)}`, `the backend refunded ${formatFen(amountFen)}`) },
      };
    },
  }),

  sportSchema: form({
    fields: [
      { name: 'version', label: t('新版本号', 'New version') },
      { name: 'jsonSchema', label: t('档案字段定义（JSON Schema 2020-12）', 'Profile fields (JSON Schema 2020-12)'), kind: 'code' },
    ],
    submit: t('发布新版本', 'Publish new version'),
    initial: (c) => ({ version: bumpPatch(c.current || null), jsonSchema: c.schema ?? '' }),
    build: (v, say, c) => {
      const version = trimmed(v, 'version');
      if (!isHigherVersion(version, c.current || null)) {
        throw new Invalid(say(`版本号须为 x.y.z 且高于当前的 ${c.current || '无'}。`, `Use x.y.z, higher than the current ${c.current || 'none'}.`));
      }
      const jsonSchema = needJson(v, 'jsonSchema', t('字段定义', 'The schema'), say);
      if (typeof jsonSchema.$schema !== 'string' || !jsonSchema.$schema.includes('2020-12')) {
        throw new Invalid(say('必须声明 2020-12 的 $schema。', '$schema must declare draft 2020-12.'));
      }
      const bad = unsupportedKeyword(jsonSchema);
      if (bad) throw new Invalid(say(`不支持的关键字：${bad}`, `Unsupported keyword: ${bad}`));
      return {
        request: { method: 'PUT', path: bff(`admin/sports/${c.sportId}/schema`), body: { version, jsonSchema } },
        title: say(`发布 ${c.sportId} ${version}`, `Publish ${c.sportId} ${version}`),
        consequence: say('球友端和商户端会立即按新字段校验运动档案。已发布的版本不能修改或删除。', 'Player and merchant apps validate profiles against it at once. A published version cannot be edited or removed.'),
        confirmLabel: say('确认发布', 'Publish'),
        danger: true,
      };
    },
  }),

  consent: form({
    fields: [
      {
        name: 'documentId',
        label: t('文档', 'Document'),
        kind: 'select',
        options: [
          { value: 'user_agreement', label: t('用户协议', 'User agreement') },
          { value: 'privacy_policy', label: t('隐私政策', 'Privacy policy') },
          { value: 'children_privacy', label: t('儿童个人信息保护规则', "Children's privacy rules") },
        ],
      },
      { name: 'version', label: t('版本号', 'Version'), placeholder: '1.0.0' },
      { name: 'effectiveAt', label: t('生效时间（上海）', 'Effective at (Shanghai)'), kind: 'datetime' },
      { name: 'materialChange', label: t('重大变更（用户须重新同意）', 'Material change (users must accept again)'), kind: 'checkbox' },
      { name: 'titleZh', label: t('中文标题', 'Chinese title') },
      { name: 'bodyZh', label: t('中文正文（Markdown）', 'Chinese body (Markdown)'), kind: 'textarea' },
      { name: 'titleEn', label: t('英文标题', 'English title') },
      { name: 'bodyEn', label: t('英文正文（Markdown）', 'English body (Markdown)'), kind: 'textarea' },
    ],
    submit: t('核对并发布', 'Review and publish'),
    build: (v, say, c) => {
      const version = trimmed(v, 'version');
      if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Invalid(say('版本号格式为 x.y.z。', 'Version must be x.y.z.'));
      const at = new Date(`${trimmed(v, 'effectiveAt')}:00+08:00`);
      if (Number.isNaN(at.getTime())) throw new Invalid(say('请选择生效时间。', 'Choose when it takes effect.'));
      const current = c[trimmed(v, 'documentId')];
      if (current && !isHigherVersion(version, current)) {
        throw new Invalid(say(`版本号须高于当前的 ${current}。`, `The version must be higher than the current ${current}.`));
      }
      const materialChange = v.materialChange === 'true';
      const locales = [
        { locale: 'zh', title: need(v, 'titleZh', t('中文标题', 'the Chinese title'), say), bodyMd: need(v, 'bodyZh', t('中文正文', 'the Chinese body'), say, 100_000) },
        { locale: 'en', title: need(v, 'titleEn', t('英文标题', 'the English title'), say), bodyMd: need(v, 'bodyEn', t('英文正文', 'the English body'), say, 100_000) },
      ];
      const documentId = trimmed(v, 'documentId');
      return {
        request: { method: 'POST', path: bff('admin/consent/documents'), body: { documentId, version, materialChange, effectiveAt: at.toISOString(), locales } },
        title: say(`发布 ${documentId} ${version}`, `Publish ${documentId} ${version}`),
        consequence: materialChange
          ? say('这是重大变更：所有用户在重新同意之前将无法使用大部分功能。发布后不能修改或撤回。', 'Material change: every user is blocked from most features until they accept it. It cannot be edited or withdrawn.')
          : say('所有应用会看到这个版本。发布后不能修改或撤回。', 'All apps will show this version. It cannot be edited or withdrawn.'),
        confirmLabel: say('确认发布', 'Publish'),
        danger: true,
      };
    },
  }),

  gearBrand: form({
    fields: [
      { name: 'slug', label: t('标识（小写字母、数字、-）', 'Slug (a-z, 0-9, -)') },
      { name: 'nameZh', label: F.nameZh },
      { name: 'nameEn', label: F.nameEn },
      { name: 'country', label: t('国家或地区（选填）', 'Country (optional)') },
    ],
    submit: t('创建品牌', 'Create brand'),
    build: (v, say) => {
      const slug = trimmed(v, 'slug');
      if (!/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/.test(slug)) throw new Invalid(say('标识只能用小写字母、数字、- 和 _。', 'Slug allows a-z, 0-9, - and _.'));
      const body = { slug, nameZh: need(v, 'nameZh', F.nameZh, say, 80), nameEn: need(v, 'nameEn', F.nameEn, say, 80), ...optional('country', trimmed(v, 'country')) };
      return {
        request: { method: 'POST', path: bff(`${gear}/brands`), body },
        title: say(`创建品牌 ${slug}`, `Create brand ${slug}`),
        consequence: say('品牌会立即出现在品牌列表中，没有删除接口。', 'The brand is listed at once; there is no delete.'),
        confirmLabel: say('确认创建', 'Create'),
        danger: false,
      };
    },
  }),

  gearCategory: form({
    fields: [
      { name: 'sportId', label: F.sportId },
      { name: 'code', label: t('品类代码', 'Category code'), placeholder: 'racket' },
      { name: 'nameZh', label: F.nameZh },
      { name: 'nameEn', label: F.nameEn },
      { name: 'family', label: t('雷达图分组（选填）', 'Radar family (optional)') },
    ],
    submit: t('创建品类', 'Create category'),
    initial: (c) => ({ sportId: c.sportId ?? '' }),
    build: (v, say) => {
      const code = trimmed(v, 'code');
      if (!/^[a-z][a-z0-9_]{0,40}$/.test(code)) throw new Invalid(say('品类代码须以小写字母开头。', 'Code must start with a lowercase letter.'));
      const body = { sportId: need(v, 'sportId', F.sportId, say, 40), code, nameZh: need(v, 'nameZh', F.nameZh, say, 80), nameEn: need(v, 'nameEn', F.nameEn, say, 80), ...optional('family', trimmed(v, 'family')) };
      return {
        request: { method: 'POST', path: bff(`${gear}/categories`), body },
        title: say(`创建品类 ${code}`, `Create category ${code}`),
        consequence: say('品类会立即对其他应用可见，没有删除接口。', 'The category is visible to other apps at once; there is no delete.'),
        confirmLabel: say('确认创建', 'Create'),
        danger: false,
      };
    },
  }),

  gearSchemaDraft: form({
    fields: [
      { name: 'categoryId', label: F.categoryId },
      { name: 'jsonSchema', label: t('规格字段定义（JSON）', 'Spec schema (JSON)'), kind: 'code' },
    ],
    submit: t('保存草稿版本', 'Save draft version'),
    build: (v, say) => {
      const categoryId = needUuid(v, 'categoryId', F.categoryId, say);
      const jsonSchema = needJson(v, 'jsonSchema', t('规格字段定义', 'The schema'), say);
      return {
        request: { method: 'POST', path: bff(`${gear}/categories/${categoryId}/schemas`), body: { jsonSchema } },
        title: say('保存字段定义草稿', 'Save schema draft'),
        consequence: say('新增一个草稿版本，发布前不影响其他应用。', 'Adds a draft version; other apps are unaffected until it is published.'),
        confirmLabel: say('确认保存', 'Save draft'),
        danger: false,
      };
    },
  }),

  gearSchemaPublish: form({
    fields: [{ name: 'schemaId', label: F.schemaId }],
    submit: t('发布字段定义', 'Publish schema'),
    build: (v, say) => {
      const id = needUuid(v, 'schemaId', F.schemaId, say);
      return {
        request: { method: 'POST', path: bff(`${gear}/schemas/${id}/publish`), body: {} },
        title: say('发布字段定义', 'Publish schema'),
        consequence: say(...GEAR_PUBLIC('字段定义', 'Schema', id)),
        confirmLabel: say('确认发布', 'Publish'),
        danger: true,
      };
    },
  }),

  gearProduct: form({
    fields: [{ name: 'product', label: t('产品草稿（JSON）', 'Draft product (JSON)'), kind: 'code' }],
    submit: t('创建草稿', 'Create draft'),
    initial: (c) => ({
      product: JSON.stringify(
        { sportId: c.sportId ?? '', categoryId: '', brandId: '', slug: '', nameZh: '', nameEn: '', summaryZh: '', summaryEn: '', variants: [{ sku: '', msrpFen: 0 }], specs: [] },
        null,
        2,
      ),
    }),
    build: (v, say) => {
      const body = needJson(v, 'product', t('产品草稿', 'The product'), say);
      for (const key of ['sportId', 'categoryId', 'brandId', 'slug', 'nameZh', 'nameEn']) {
        if (typeof body[key] !== 'string' || !body[key]) throw new Invalid(say(`缺少 ${key}。`, `${key} is missing.`));
      }
      if (!Array.isArray(body.variants) || body.variants.length === 0) throw new Invalid(say('至少需要一个 variants 项。', 'Add at least one variant.'));
      return {
        request: { method: 'POST', path: bff(`${gear}/products`), body },
        title: say('创建产品草稿', 'Create draft product'),
        consequence: say('创建后为草稿，发布前球友端看不到。', 'It stays a draft, hidden from players until published.'),
        confirmLabel: say('确认创建', 'Create draft'),
        danger: false,
      };
    },
  }),

  gearProductPublish: form({
    fields: [{ name: 'productId', label: F.productId }],
    submit: t('发布产品', 'Publish product'),
    build: (v, say) => {
      const id = needUuid(v, 'productId', F.productId, say);
      return {
        request: { method: 'POST', path: bff(`${gear}/products/${id}/publish`), body: {} },
        title: say('发布产品', 'Publish product'),
        consequence: say(...GEAR_PUBLIC('产品', 'Product', id)),
        confirmLabel: say('确认发布', 'Publish'),
        danger: true,
      };
    },
  }),

  gearScores: form({
    fields: [
      { name: 'productId', label: F.productId },
      { name: 'scores', label: t('评分草稿（JSON）', 'Draft scores (JSON)'), kind: 'code' },
    ],
    submit: t('保存评分草稿', 'Save score draft'),
    initial: () => ({ scores: JSON.stringify({ scores: [{ key: 'attack', score: 80, source: 'expert' }] }, null, 2) }),
    build: (v, say) => {
      const id = needUuid(v, 'productId', F.productId, say);
      const body = needJson(v, 'scores', t('评分', 'Scores'), say);
      const scores = body.scores;
      const valid =
        Array.isArray(scores) &&
        scores.length > 0 &&
        scores.every((s: { key?: unknown; score?: unknown; source?: unknown }) => typeof s?.key === 'string' && Number.isInteger(s.score) && (s.score as number) >= 0 && (s.score as number) <= 100 && typeof s.source === 'string');
      if (!valid) throw new Invalid(say('scores 每项需要 key、0 到 100 的整数 score 和 source。', 'Each score needs key, an integer score 0-100 and source.'));
      return {
        request: { method: 'PUT', path: bff(`gear-ratings/admin/products/${id}`), body },
        title: say('替换评分草稿', 'Replace score draft'),
        consequence: say('整组评分会被替换并回到草稿状态；已发布的雷达图会暂时下线。', 'All scores are replaced and return to draft; a published radar goes offline until republished.'),
        confirmLabel: say('确认替换', 'Replace'),
        danger: true,
      };
    },
  }),

  gearScoresPublish: form({
    fields: [{ name: 'productId', label: F.productId }],
    submit: t('发布评分', 'Publish scores'),
    build: (v, say) => {
      const id = needUuid(v, 'productId', F.productId, say);
      return {
        request: { method: 'POST', path: bff(`gear-ratings/admin/products/${id}/publish`), body: {} },
        title: say('发布雷达评分', 'Publish radar scores'),
        consequence: say(...GEAR_PUBLIC('产品雷达评分', 'Radar scores of product', id)),
        confirmLabel: say('确认发布', 'Publish'),
        danger: true,
      };
    },
  }),

  assignRole: form({
    fields: [
      { name: 'userId', label: t('用户编号', 'User ID') },
      {
        name: 'role',
        label: t('平台角色', 'Platform role'),
        kind: 'select',
        options: [
          { value: 'athlete', label: t('运动者 athlete', 'athlete') },
          { value: 'guardian', label: t('监护人 guardian', 'guardian') },
          { value: 'coach', label: t('教练 coach', 'coach') },
          { value: 'merchant_staff', label: t('商户员工 merchant_staff', 'merchant_staff') },
          { value: 'ops', label: t('运营 ops', 'ops') },
          { value: 'platform_admin', label: t('平台管理员 platform_admin', 'platform_admin') },
        ],
      },
    ],
    submit: t('授予角色', 'Grant role'),
    build: (v, say) => {
      const userId = needUuid(v, 'userId', t('用户编号', 'User ID'), say);
      const role = need(v, 'role', t('平台角色', 'a role'), say, 40);
      return {
        request: { method: 'POST', path: bff('admin/identity/roles'), body: { userId, role } },
        title: say(`授予角色 ${role}`, `Grant role ${role}`),
        consequence: say(`用户 ${userId} 将获得 ${role} 角色的权限。后台没有撤销角色的接口。`, `User ${userId} gains the permissions of ${role}. The console has no way to remove a role.`),
        confirmLabel: say('确认授予', 'Grant'),
        danger: true,
      };
    },
  }),

  pin: form({
    fields: [
      { name: 'sportId', label: F.sportId, placeholder: 'badminton' },
      { name: 'postId', label: t('帖子编号', 'Post ID') },
    ],
    submit: t('置顶帖子', 'Pin post'),
    build: (v, say) => {
      const sportId = need(v, 'sportId', F.sportId, say, 40);
      const postId = needUuid(v, 'postId', t('帖子编号', 'Post ID'), say);
      return {
        request: { method: 'PUT', path: bff('community/admin/pins'), body: { sportId, postId } },
        title: say('置顶帖子', 'Pin post'),
        consequence: say(`帖子会置顶在 ${sportId} 社区首页，每个项目最多 3 条。`, `The post is pinned at the top of the ${sportId} community; at most 3 per sport.`),
        confirmLabel: say('确认置顶', 'Pin'),
        danger: false,
      };
    },
  }),

  unpin: form({
    fields: [
      { name: 'sportId', label: F.sportId, placeholder: 'badminton' },
      { name: 'postId', label: t('帖子编号', 'Post ID') },
    ],
    submit: t('取消置顶', 'Unpin post'),
    build: (v, say) => {
      const sportId = need(v, 'sportId', F.sportId, say, 40);
      if (!/^[a-z][a-z0-9_-]{0,39}$/.test(sportId)) throw new Invalid(say('运动项目编号格式不正确。', 'Sport ID has an invalid format.'));
      const postId = needUuid(v, 'postId', t('帖子编号', 'Post ID'), say);
      return {
        request: { method: 'DELETE', path: bff(`community/admin/pins/${sportId}/${postId}`) },
        title: say('取消置顶', 'Unpin post'),
        consequence: say('帖子不再置顶，内容本身保留。', 'The post loses its pin; the post itself stays.'),
        confirmLabel: say('确认取消', 'Unpin'),
        danger: false,
      };
    },
  }),

  gearSchemaUpdate: form({
    fields: [
      { name: 'categoryId', label: F.categoryId },
      { name: 'schemaId', label: F.schemaId },
      { name: 'jsonSchema', label: t('规格字段定义（JSON）', 'Spec schema (JSON)'), kind: 'code' },
    ],
    submit: t('更新草稿', 'Update draft'),
    build: (v, say) => {
      const categoryId = needUuid(v, 'categoryId', F.categoryId, say);
      const schemaId = needUuid(v, 'schemaId', F.schemaId, say);
      const jsonSchema = needJson(v, 'jsonSchema', t('规格字段定义', 'The schema'), say);
      return {
        request: { method: 'PATCH', path: bff(`${gear}/categories/${categoryId}/schemas`), body: { schemaId, jsonSchema } },
        title: say('更新字段定义草稿', 'Update schema draft'),
        consequence: say('覆盖该草稿版本的内容。已发布的版本不能修改。', 'Overwrites the draft version. Published versions cannot change.'),
        confirmLabel: say('确认更新', 'Update draft'),
        danger: false,
      };
    },
  }),

  gearProductPatch: form({
    fields: [
      { name: 'productId', label: F.productId },
      { name: 'patch', label: t('要修改的字段（JSON）', 'Fields to change (JSON)'), kind: 'code' },
    ],
    submit: t('修改产品', 'Update product'),
    initial: () => ({ patch: JSON.stringify({ summaryZh: '' }, null, 2) }),
    build: (v, say) => {
      const id = needUuid(v, 'productId', F.productId, say);
      const body = needJson(v, 'patch', t('修改内容', 'The change'), say);
      const allowed = ['nameZh', 'nameEn', 'summaryZh', 'summaryEn', 'brandId', 'categoryId', 'variants', 'specs', 'mediaAssetIds'];
      const keys = Object.keys(body);
      const unknown = keys.find((key) => !allowed.includes(key));
      if (unknown) throw new Invalid(say(`不能修改字段 ${unknown}。`, `Field ${unknown} cannot be changed.`));
      if (keys.length === 0) throw new Invalid(say('请至少修改一个字段。', 'Change at least one field.'));
      return {
        request: { method: 'PATCH', path: bff(`${gear}/products/${id}`), body },
        title: say('修改产品', 'Update product'),
        consequence: say('如果产品已发布，修改会立即对球友端和其他应用生效。', 'If the product is published, the change reaches players and other apps at once.'),
        confirmLabel: say('确认修改', 'Update'),
        danger: true,
      };
    },
  }),

  advisorReindex: form({
    fields: [],
    submit: t('重建顾问索引', 'Rebuild advisor index'),
    build: (_v, say) => ({
      request: { method: 'POST', path: bff('ai-advisor/admin/reindex'), body: {} },
      title: say('重建 AI 顾问索引', 'Rebuild AI advisor index'),
      consequence: say('为全部已发布装备重新生成向量，可能耗时且产生调用费用。', 'Re-embeds every published product; it can take a while and may cost model calls.'),
      confirmLabel: say('确认重建', 'Rebuild'),
      danger: false,
    }),
  }),

  gearReindex: form({
    fields: [],
    submit: t('重建搜索索引', 'Rebuild search index'),
    build: (_v, say) => ({
      request: { method: 'POST', path: bff('gear-search/admin/reindex'), body: {} },
      title: say('重建搜索索引', 'Rebuild search index'),
      consequence: say('按当前已发布数据重建全部装备搜索文档。仅本地和沙箱环境可用。', 'Rebuilds every search document from published data. Local and sandbox only.'),
      confirmLabel: say('确认重建', 'Rebuild'),
      danger: false,
    }),
  }),

  gearImportDemo: form({
    fields: [],
    submit: t('导入演示数据', 'Import demo data'),
    build: (_v, say) => ({
      request: { method: 'POST', path: bff(`${gear}/import/demo`), body: {} },
      title: say('导入演示装备数据', 'Import demo gear'),
      consequence: say('写入演示品牌、品类和产品，其他应用会看到。仅本地和沙箱环境可用。', 'Writes demo brands, categories and products that other apps will see. Local and sandbox only.'),
      confirmLabel: say('确认导入', 'Import'),
      danger: true,
    }),
  }),
} satisfies Record<string, FormDef>;

export type FormId = keyof typeof FORMS;

// ---- actions that are buttons rather than forms ----

export type Decision = 'approve' | 'reject' | 'suspend';

export function decisionPlan(tenantId: string, name: string, decision: Decision, notes: string, locale: Locale): Built {
  const say = (zh: string, en: string) => (locale === 'en' ? en : zh);
  const reason = notes.trim();
  if (decision !== 'approve' && !reason) return { ok: false, error: say('驳回或暂停必须填写原因。', 'A reason is required to reject or suspend.') };
  if (reason.length > 2000) return { ok: false, error: say('备注最多 2000 字。', 'Notes are limited to 2000 characters.') };
  const words = {
    approve: [say('通过审核', 'Approve'), say(`「${name}」将成为已认证商户，可以对球友营业。通过后无法在后台撤销或暂停。`, `"${name}" becomes a verified merchant open to players. The console cannot undo or suspend it afterwards.`)],
    reject: [say('驳回申请', 'Reject'), say(`「${name}」的入驻申请将被驳回，原因会发给商户。`, `The application of "${name}" is rejected and the reason is sent to the merchant.`)],
    suspend: [say('暂停商户', 'Suspend'), say(`「${name}」将被暂停，不能营业。后台没有恢复接口。`, `"${name}" is suspended and cannot trade. The console has no way to restore it.`)],
  }[decision] as [string, string];
  return {
    ok: true,
    plan: {
      request: { method: 'POST', path: bff(`admin/tenants/${tenantId}/onboarding/decision`), body: { decision, ...optional('notes', reason) } },
      title: words[0],
      consequence: words[1],
      confirmLabel: say(`确认${words[0]}`, `Confirm: ${words[0]}`),
      danger: decision !== 'approve',
    },
  };
}

export function flagPlan(key: string, enabled: boolean, reference: string, locale: Locale): Built {
  const say = (zh: string, en: string) => (locale === 'en' ? en : zh);
  const ref = reference.trim();
  if (key === 'payments.live' && enabled && !ref) return { ok: false, error: say('开启真实支付需要法务意见编号。', 'Live payments need a counsel opinion reference.') };
  const verb = enabled ? say('开启', 'Turn on') : say('关闭', 'Turn off');
  return {
    ok: true,
    plan: {
      request: { method: 'PATCH', path: bff(`admin/feature-flags/${key}`), body: { enabled, ...optional('counselOpinionReference', ref) } },
      title: `${verb} ${key}`,
      consequence: say(`将对全平台${verb} ${key}，约 30 秒内生效。`, `${verb} ${key} for the whole platform; it takes effect within about 30 seconds.`),
      confirmLabel: say(`确认${verb}`, `Confirm: ${verb}`),
      danger: !enabled || key === 'payments.live',
    },
  };
}

export type ModerationDecision = 'approve' | 'reject' | 'remove';

export function moderationPlan(
  kind: 'post' | 'review',
  id: string,
  decision: ModerationDecision,
  locale: Locale,
  /** `images` is how many attachments the moderator cannot see; null when unknown. */
  { excerpt = '', images = 0 }: { excerpt?: string; images?: number | null } = {},
): Plan {
  const say = (zh: string, en: string) => (locale === 'en' ? en : zh);
  const noun = kind === 'post' ? say('帖子', 'post') : say('评价', 'review');
  const [verb, consequence] = {
    approve: [say('通过', 'Approve'), say(`该${noun}将公开显示。`, `The ${noun} becomes visible to everyone.`)],
    reject: [say('驳回', 'Reject'), say(`该${noun}不会公开，作者会看到未通过。`, `The ${noun} stays hidden and the author sees it was refused.`)],
    remove: [say('下架', 'Remove'), say(`该${noun}将从平台移除，后台无法恢复。`, `The ${noun} is taken down; the console cannot restore it.`)],
  }[decision] as [string, string];
  const path = kind === 'post' ? `community/admin/moderation-queue/${id}/decision` : `reviews/admin/moderation-queue/${id}/decision`;
  const short = excerpt.replace(/\s+/g, ' ').trim();
  const which = say(`编号 ${id}${short ? `「${short.slice(0, 40)}」` : ''}`, `ID ${id}${short ? ` "${short.slice(0, 40)}"` : ''}`);
  const unseen =
    images === null
      ? say('我无法确认是否带有图片，仍要通过。', 'I cannot tell whether images are attached and approve anyway.')
      : say(`我没有看到所附的 ${images} 张图片，仍要通过。`, `I have not seen the ${images} attached image(s) and approve anyway.`);
  return {
    ...(decision === 'approve' && images !== 0 ? { acknowledge: unseen } : {}),
    request: { method: 'POST', path: bff(path), body: { decision } },
    title: locale === 'en' ? `${verb} ${noun}` : `${verb}${noun}`,
    consequence: `${consequence} ${which}`,
    confirmLabel: say(`确认${verb}`, `Confirm: ${verb}`),
    danger: decision !== 'approve',
  };
}

export function sportOpenPlan(sportId: string, name: string, open: boolean, locale: Locale): Plan {
  const say = (zh: string, en: string) => (locale === 'en' ? en : zh);
  return {
    request: { method: 'PATCH', path: bff(`admin/sports/${sportId}`), body: { open } },
    title: open ? say(`开放${name}`, `Open ${name}`) : say(`关闭${name}`, `Close ${name}`),
    consequence: open
      ? say('球友可以立即建立该项目档案，并向预约通知名单推送消息，推送无法撤回。', 'Players can create profiles at once and the waitlist is notified; the notices cannot be recalled.')
      : say('球友将不能再建立或修改该项目档案。', 'Players can no longer create or edit profiles for it.'),
    confirmLabel: open ? say('确认开放', 'Open sport') : say('确认关闭', 'Close sport'),
    danger: true,
  };
}
