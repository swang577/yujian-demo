/** Shapes and pure helpers for community, notifications and the advisor. */
export type PostType = 'experience' | 'guide' | 'showoff' | 'question';
export const POST_TYPES: readonly PostType[] = ['experience', 'guide', 'showoff', 'question'];

export type PostLink = { type: string; id: string; titleZh: string | null; titleEn: string | null };

export type Post = {
  id: string;
  authorAccountId: string;
  sportId: string | null;
  type: PostType;
  title: string | null;
  body: string;
  assetIds?: string[];
  status: string;
  likeCount: number;
  commentCount: number;
  saveCount: number;
  publishedAt: string | null;
  createdAt: string;
  pinned: boolean;
  liked: boolean;
  saved: boolean;
  links: PostLink[];
};

export type Comment = { id: string; parentCommentId: string | null; authorAccountId: string; body: string; createdAt: string; replies?: Comment[] };

export type Feed = { items: Post[]; nextCursor: string | null };

export function isFeed(v: unknown): v is Feed {
  return typeof v === 'object' && v !== null && Array.isArray((v as { items?: unknown }).items);
}

export type InboxItem = { id: string; category: string; title: string; body: string; readAt: string | null; createdAt: string; deepLink?: string | null };

const CLASS_LINK = /^aiyundong:\/\/classes\//;
/** Guardian notices: a missed class, or a check-in pointing at the class session. */
export function isAttendanceNotice(item: Pick<InboxItem, 'category' | 'deepLink'>): boolean {
  return item.category === 'attendance' || (item.category === 'class' && CLASS_LINK.test(item.deepLink ?? ''));
}
/** Mobile deep links that have a web screen. */
export function deepLinkHref(deepLink: string | null | undefined): string | null {
  return deepLink && CLASS_LINK.test(deepLink) ? '/me#classes' : null;
}
export type InboxPage = { items: InboxItem[]; nextCursor: string | null };

export type Preference = { category: string; pushEnabled: boolean; smsEnabled: boolean };
/** Categories the backend refuses to switch off (CATEGORY_NOT_CONFIGURABLE). */
export const LOCKED_CATEGORIES: readonly string[] = ['critical', 'security', 'payment'];

export type Disclosure = { modelName: string; filingNumber: string; environmentLabel: string | null };
export type Citation = { productId: string | null; fieldKey: string | null; source: string; snippet: string };
export type AdvisorMessage = { id: string; role: string; content: string; citations: Citation[] | null; createdAt?: string };

/** No display names are exposed, so authors are told apart by a short id; your own posts say so. */
export function authorLabel(authorId: string, viewerId: string | null, me: string, user: (id: string) => string): string {
  return authorId === viewerId ? me : user(authorId.slice(0, 4).toUpperCase());
}

/** Group key for the inbox: today, yesterday, else MM/DD, all in Asia/Shanghai. */
export function dayBucket(iso: string, now: Date = new Date()): 'today' | 'yesterday' | string {
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const target = day(new Date(iso));
  if (target === day(now)) return 'today';
  if (target === day(new Date(now.getTime() - 86_400_000))) return 'yesterday';
  return `${target.slice(5, 7)}/${target.slice(8, 10)}`;
}

/** Severity dot, as in the demo's three colours. */
export function dotClass(category: string): 'r' | 'a' | 'g' {
  if (category === 'critical' || category === 'security') return 'r';
  if (category === 'payment' || category === 'booking' || category === 'class') return 'a';
  return 'g';
}

export function linkHref(link: PostLink): string | null {
  if (link.type === 'coach') return `/services/coaches/${link.id}`;
  if (link.type === 'gear_product') return `/mall/${link.id}`;
  return null;
}
