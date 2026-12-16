/** Read shapes, taken from the backend services (admin console, flags, sports, consent, gear search). */
export type OnboardingItem = { tenantId: string; displayName: string; status: string; submittedAt: string | null; reviewStatus: string | null };
export type OnboardingList = { items: OnboardingItem[]; nextCursor: string | null };
export type OnboardingDetail = {
  tenantId: string;
  displayName: string;
  status: string;
  submittedAt: string | null;
  review: { status: string; notes: string | null } | null;
  legalEntity: {
    legalName: string | null;
    usccPresent: boolean;
    businessLicenseAssetId: string | null;
    legalRepresentativeName: string | null;
    contactPhone: string | null;
    bankAccountName: string | null;
  };
  primaryLocation: { name: string; addressLine: string; cityCode: string | null; districtCode: string | null } | null;
  submitter: { userId: string | null };
};
export type AdminUser = { id: string; displayName: string | null; phoneMasked: string | null; createdAt: string };
export type UserList = { users: AdminUser[]; nextCursor: string | null };
export type AuditEntry = { id: string; actorType: string; actorId: string; action: string; targetType: string; targetId: string; createdAt: string; metadata: unknown };
export type AuditList = { entries: AuditEntry[]; nextCursor: string | null };
export type FlagList = { flags: Array<{ key: string; enabled: boolean; description: string; updatedAt: string }> };
export type ModuleList = {
  requiresRestart: boolean;
  modules: Array<{ id: string; version: string; kind: string; running: boolean; configured: boolean }>;
};
export type SportList = { items: Array<{ id: string; nameZh: string; nameEn: string; open: boolean }> };
export type SportSchema = { sportId: string; version: string; jsonSchema: Record<string, unknown> };
export type ConsentDocuments = { documents: Array<{ documentId: string; version: string; materialChange: boolean; effectiveAt: string }> };
export type ConsentVersion = { documentId: string; version: string; title: string; bodyMd: string };
export type GearSearchList = { items: Array<Record<string, unknown>>; nextCursor: string | null };

export const MERCHANT_STATUSES = ['submitted', 'verified', 'suspended', 'draft'] as const;
export type MerchantStatusFilter = (typeof MERCHANT_STATUSES)[number];

export const STATUS_LABELS: Record<string, { 'zh-CN': string; en: string; tone: string }> = {
  draft: { 'zh-CN': '草稿', en: 'Draft', tone: '' },
  submitted: { 'zh-CN': '待审核', en: 'Awaiting review', tone: 'a' },
  verified: { 'zh-CN': '已认证', en: 'Verified', tone: 'g' },
  rejected: { 'zh-CN': '已驳回', en: 'Rejected', tone: 'r' },
  suspended: { 'zh-CN': '已暂停', en: 'Suspended', tone: 'r' },
};

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export type AuditFilters = { action: string; actor: string; tenant: string; from: string; to: string };

/** Form values to backend query. Dates are whole Asia/Shanghai days. */
export function auditQuery(filters: AuditFilters, cursor?: string): string {
  const q = new URLSearchParams({ limit: '30' });
  for (const key of ['action', 'actor', 'tenant'] as const) {
    if (filters[key]) q.set(key, filters[key]);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(filters.from)) q.set('from', `${filters.from}T00:00:00.000+08:00`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(filters.to)) q.set('to', `${filters.to}T23:59:59.999+08:00`);
  if (cursor) q.set('cursor', cursor);
  return q.toString();
}

export type QueuePost = { id: string; authorAccountId: string; sportId: string; type: string; title?: string | null; body: string; createdAt: string; moderation?: unknown };
export type ContentReport = { id: string; targetKind: string; targetId: string; reasonCode: string; note: string | null; createdAt: string };
export type CommunityQueue = { posts: QueuePost[]; reports: ContentReport[] };
export type SpotCheckQueue = { items: Array<{ id: string; postId: string; enqueuedAt: string; post: { id: string; status: string; type: string; body: string; sportId: string } | null }> };
export type ReviewQueue = { reviews: Array<Record<string, unknown>> };
export type RadarDimensions = { family: string; labels: string[]; keys: string[] };

export type AttachedImage = { assetId: string; verdict: string | null; labels: string[] };

function judgedImages(moderation: unknown): AttachedImage[] | null {
  const images = (moderation as { images?: unknown } | null | undefined)?.images;
  if (!Array.isArray(images)) return null;
  return images.map((image: { assetId?: unknown; verdict?: unknown; labels?: unknown }, index) => ({
    assetId: typeof image?.assetId === 'string' ? image.assetId : `#${index + 1}`,
    verdict: typeof image?.verdict === 'string' ? image.verdict : null,
    labels: Array.isArray(image?.labels) ? image.labels.filter((l): l is string => typeof l === 'string') : [],
  }));
}

/**
 * Images attached to queued content, or null when that cannot be told. `assetIds` is the attachment list
 * where the backend gives one; `moderation` adds the machine verdicts (and is the only list for queued posts).
 */
export function attachedImages(moderation: unknown, assetIds?: unknown): AttachedImage[] | null {
  const judged = judgedImages(moderation);
  if (!Array.isArray(assetIds)) return judged;
  return assetIds.map((id) => judged?.find((image) => image.assetId === id) ?? { assetId: String(id), verdict: null, labels: [] });
}
export type AdminOrderLine = { id: string; title: string; quantity: number; lineTotalFen: number; refundedFen: number; refundPendingFen: number };
export type AdminOrder = {
  id: string;
  orderNo: string;
  buyerPhoneMasked: string | null;
  payableFen: number;
  createdAt: string;
  displayStatus: { zh: string; en: string };
  lines: AdminOrderLine[];
};
export type AdminOrderList = { items: AdminOrder[]; nextCursor: string | null };
export type VenueLocation = { locationId: string; tenantId: string; name: string; venueName: string; addressLine: string | null };
export type VenueLocationList = { items: VenueLocation[]; nextCursor: string | null };
