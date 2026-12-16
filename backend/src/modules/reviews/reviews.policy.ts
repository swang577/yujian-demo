import { ApiException } from '../../core/kernel/http/api.exception';

export const REVIEW_DAILY_LIMIT = 20;
export const EDIT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const LIST_DEFAULT_LIMIT = 20;
export const LIST_MAX_LIMIT = 50;

export const FENCING_LEVEL_BANDS = [
  '体验',
  '启蒙',
  '青少年入门',
  '青少年参赛',
  '市级青少年赛事',
  '省级赛事',
  '全国赛事',
] as const;

export const BADMINTON_LEVEL_BANDS = ['刚入门', '能打回合', '业余中级', '业余高级', '高水平'] as const;

const FENCING_WEAPONS = new Set(['foil', 'epee', 'sabre']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ReviewSort = 'recent' | 'helpful';

export interface ListQuery {
  similarToMe: boolean;
  sort: ReviewSort;
  cursor: ReviewCursor | null;
  limit: number;
}

export interface ReviewCursor {
  sort: ReviewSort;
  helpfulCount: number;
  publishedAt: string;
  id: string;
}

export interface SimilarityProfile {
  sportId: string;
  levelLabel: string;
  band: number | null;
  weapon: string | null;
}

export interface SimilarityReview {
  sportId: string;
  levelLabel: string;
  weapon: string | null;
}

const SCALES: Record<string, readonly string[]> = {
  fencing: FENCING_LEVEL_BANDS,
  badminton: BADMINTON_LEVEL_BANDS,
};

export function bandIndex(sportId: string, label: string): number | null {
  const scale = SCALES[sportId];
  if (!scale) return null;
  const index = scale.indexOf(label.trim());
  return index >= 0 ? index : null;
}

export function profileSimilarity(
  sportId: string,
  fields: Record<string, unknown>,
  levelLabel: string | null,
): SimilarityProfile {
  const label = callerLevelLabel(sportId, fields, levelLabel);
  const weapon = sportId === 'fencing' ? fencingWeapon(fields) : null;
  return { sportId, levelLabel: label, band: bandIndex(sportId, label), weapon };
}

export function matchesSimilar(review: SimilarityReview, profiles: readonly SimilarityProfile[]): boolean {
  const profile = profiles.find((item) => item.sportId === review.sportId);
  if (!profile) return false;
  const reviewBand = bandIndex(review.sportId, review.levelLabel);
  if (!levelsWithinOne(profile.band, profile.levelLabel, reviewBand, review.levelLabel)) return false;
  if (profile.weapon && profile.weapon !== review.weapon) return false;
  return true;
}

export function editWindowClosed(publishedAt: Date | null, now: Date): boolean {
  if (!publishedAt) return false;
  return now.getTime() >= publishedAt.getTime() + EDIT_WINDOW_MS;
}

export function shanghaiDayStart(now: Date): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  return new Date(`${year}-${month}-${day}T00:00:00+08:00`);
}

export function shanghaiDayEnd(start: Date): Date {
  return new Date(start.getTime() + 24 * 60 * 60 * 1000);
}

export function encodeReviewCursor(sort: ReviewSort, helpfulCount: number, publishedAt: string, id: string): string {
  return Buffer.from(`${sort}\n${helpfulCount}\n${publishedAt}\n${id}`, 'utf8').toString('base64url');
}

export function decodeReviewCursor(value: string): ReviewCursor | null {
  if (!value || value.length > 512) return null;
  let text = '';
  try {
    text = Buffer.from(value, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const [sort, count, publishedAt, id] = text.split('\n');
  if (sort !== 'recent' && sort !== 'helpful') return null;
  if (!count || !/^\d+$/.test(count)) return null;
  if (!publishedAt || Number.isNaN(Date.parse(publishedAt))) return null;
  if (!id || !UUID_RE.test(id)) return null;
  return { sort, helpfulCount: Number(count), publishedAt, id };
}

export function parseListQuery(input: { similarToMe?: string; sort?: string; cursor?: string; limit?: string }): ListQuery {
  const similarToMe = parseFlag(input.similarToMe);
  const sort = parseSort(input.sort);
  let cursor: ReviewCursor | null = null;
  if (input.cursor !== undefined && input.cursor !== '') {
    cursor = decodeReviewCursor(input.cursor);
    if (!cursor || cursor.sort !== sort) throw new ApiException(400, 'VALIDATION_FAILED');
  }
  return { similarToMe, sort, cursor, limit: parseLimit(input.limit) };
}

export function isModerator(user: { realm?: string; roles: string[] } | undefined): boolean {
  if (!user || user.realm !== 'admin') return false;
  return user.roles.includes('moderator') || user.roles.includes('super_admin');
}

function levelsWithinOne(
  callerBand: number | null,
  callerLabel: string,
  reviewBand: number | null,
  reviewLabel: string,
): boolean {
  if (callerBand !== null && reviewBand !== null) return Math.abs(callerBand - reviewBand) <= 1;
  const left = callerLabel.trim();
  return left.length > 0 && left === reviewLabel.trim();
}

function callerLevelLabel(sportId: string, fields: Record<string, unknown>, stored: string | null): string {
  if (sportId === 'badminton' && typeof fields.level === 'number') {
    const label = BADMINTON_LEVEL_BANDS[fields.level - 1];
    if (label) return label;
  }
  if (typeof fields.lvl === 'string' && fields.lvl.trim()) return fields.lvl.trim();
  return stored?.trim() ?? '';
}

function fencingWeapon(fields: Record<string, unknown>): string | null {
  return typeof fields.weapon === 'string' && FENCING_WEAPONS.has(fields.weapon) ? fields.weapon : null;
}

function parseFlag(value: string | undefined): boolean {
  if (value === undefined || value === '' || value === 'false') return false;
  if (value === 'true') return true;
  throw new ApiException(400, 'VALIDATION_FAILED');
}

function parseSort(value: string | undefined): ReviewSort {
  if (value === undefined || value === '' || value === 'recent') return 'recent';
  if (value === 'helpful') return 'helpful';
  throw new ApiException(400, 'VALIDATION_FAILED');
}

function parseLimit(value: string | undefined): number {
  if (value === undefined || value === '') return LIST_DEFAULT_LIMIT;
  if (!/^\d+$/.test(value.trim())) throw new ApiException(400, 'VALIDATION_FAILED');
  const limit = Number(value);
  if (limit < 1 || limit > LIST_MAX_LIMIT) throw new ApiException(400, 'VALIDATION_FAILED');
  return limit;
}
