/** Shapes of `GET /v1/admin/events` and `/reports` (backend `events.staff.service.ts`). */
export type AdminEvent = {
  id: string;
  kind: 'game' | 'tournament';
  sportId: string;
  title: string;
  startsAt: string;
  status: 'draft' | 'published' | 'completed' | 'cancelled';
  creatorType: 'player' | 'club';
  tenantId: string;
  hidden: boolean;
  cancelReason: string | null;
};
export type AdminEventList = { items: AdminEvent[] };
export type EventReport = { id: string; eventId: string; eventTitle: string; reason: string; note: string; createdAt: string };
export type EventReportList = { items: EventReport[] };

export const EVENT_KIND = {
  game: { 'zh-CN': '球局', en: 'Game' },
  tournament: { 'zh-CN': '赛事', en: 'Tournament' },
} as const;

export const EVENT_STATUS = {
  draft: { 'zh-CN': '草稿', en: 'Draft' },
  published: { 'zh-CN': '已发布', en: 'Published' },
  completed: { 'zh-CN': '已结束', en: 'Completed' },
  cancelled: { 'zh-CN': '已取消', en: 'Cancelled' },
} as const;

const REASONS: Record<string, { 'zh-CN': string; en: string }> = {
  spam: { 'zh-CN': '广告或重复', en: 'Spam' },
  fraud: { 'zh-CN': '欺诈或收费', en: 'Fraud' },
  unsafe: { 'zh-CN': '安全风险', en: 'Unsafe' },
  abuse: { 'zh-CN': '辱骂或不当内容', en: 'Abuse' },
  other: { 'zh-CN': '其他', en: 'Other' },
};
export const reasonLabel = (reason: string, locale: 'zh-CN' | 'en') => REASONS[reason]?.[locale] ?? reason;

export const PAGE = 20;
export function eventsQuery(params: { q?: string; status?: string; offset?: string }) {
  const q = params.q?.trim().slice(0, 50) ?? '';
  const status = params.status && params.status in EVENT_STATUS ? params.status : '';
  const offset = Math.min(10_000, Math.max(0, Math.floor(Number(params.offset)) || 0));
  const query = new URLSearchParams({ limit: String(PAGE), ...(q ? { q } : {}), ...(status ? { status } : {}), ...(offset ? { offset: String(offset) } : {}) });
  return { q, status, offset, query: query.toString() };
}
