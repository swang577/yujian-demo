import type { AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { ApiException } from '../../core/kernel/http/api.exception';
import { POST_TYPES, type PostType } from './community.dto';

export const POST_DAILY_LIMIT = 10;
export const COMMENT_HOURLY_LIMIT = 60;
export const COMMENT_WINDOW_MS = 60 * 60 * 1000;
export const PIN_LIMIT = 3;
export const SPOT_CHECK_RATE = 0.05;
export const FEED_DEFAULT_LIMIT = 20;
export const FEED_MAX_LIMIT = 50;

const SPORT_ID = /^[a-z][a-z0-9_-]{0,39}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface FeedCursor {
  publishedAt: string;
  id: string;
}

export interface FeedQuery {
  sportId: string | null;
  type: PostType | null;
  cursor: FeedCursor | null;
  limit: number;
}

let spotCheckRandom: () => number = Math.random;

/** Tests set this so the 5% spot-check draw does not depend on chance. */
export function useSpotCheck(next: () => number): void {
  spotCheckRandom = next;
}

export function selectedForSpotCheck(sample: number, rate = SPOT_CHECK_RATE): boolean {
  return sample >= 0 && sample < rate;
}

export function drawSpotCheck(): boolean {
  return selectedForSpotCheck(spotCheckRandom());
}

export function isModerator(user: AuthenticatedUser | undefined): boolean {
  if (!user || user.realm !== 'admin') return false;
  return user.roles.includes('moderator') || user.roles.includes('super_admin');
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

export function commentParentId(parent: { id: string; parentCommentId: string | null }): string {
  return parent.parentCommentId ?? parent.id;
}

export function encodeFeedCursor(publishedAt: string, id: string): string {
  return Buffer.from(`${publishedAt}|${id}`, 'utf8').toString('base64url');
}

export function decodeFeedCursor(value: string): FeedCursor | null {
  if (!value || value.length > 512) return null;
  let text = '';
  try {
    text = Buffer.from(value, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const split = text.lastIndexOf('|');
  if (split <= 0) return null;
  const publishedAt = text.slice(0, split);
  const id = text.slice(split + 1);
  if (Number.isNaN(Date.parse(publishedAt))) return null;
  if (!UUID_RE.test(id)) return null;
  return { publishedAt, id };
}

export function parseFeedQuery(input: { sportId?: string; type?: string; cursor?: string; limit?: string }): FeedQuery {
  const sportId = optionalSport(input.sportId);
  const type = optionalType(input.type);
  let cursor: FeedCursor | null = null;
  if (input.cursor !== undefined && input.cursor !== '') {
    cursor = decodeFeedCursor(input.cursor);
    if (!cursor) throw new ApiException(400, 'VALIDATION_FAILED');
  }
  return { sportId, type, cursor, limit: parseLimit(input.limit) };
}

export function parseRelatedQuery(input: { linkTargetType?: string; linkTargetId?: string; cursor?: string; limit?: string }): {
  type: string;
  id: string;
  cursor: FeedCursor | null;
  limit: number;
} {
  const type = input.linkTargetType?.trim() ?? '';
  const id = input.linkTargetId?.trim() ?? '';
  if (!type || !id || type.length > 64 || id.length > 200) throw new ApiException(400, 'VALIDATION_FAILED');
  let cursor: FeedCursor | null = null;
  if (input.cursor !== undefined && input.cursor !== '') {
    cursor = decodeFeedCursor(input.cursor);
    if (!cursor) throw new ApiException(400, 'VALIDATION_FAILED');
  }
  return { type, id, cursor, limit: parseLimit(input.limit) };
}

function optionalSport(value: string | undefined): string | null {
  if (value === undefined || value === '') return null;
  const trimmed = value.trim();
  if (!SPORT_ID.test(trimmed)) throw new ApiException(400, 'VALIDATION_FAILED');
  return trimmed;
}

function optionalType(value: string | undefined): PostType | null {
  if (value === undefined || value === '') return null;
  const trimmed = value.trim();
  if (!(POST_TYPES as readonly string[]).includes(trimmed)) throw new ApiException(400, 'VALIDATION_FAILED');
  return trimmed as PostType;
}

function parseLimit(value: string | undefined): number {
  if (value === undefined || value === '') return FEED_DEFAULT_LIMIT;
  if (!/^\d+$/.test(value.trim())) throw new ApiException(400, 'VALIDATION_FAILED');
  const limit = Number(value);
  if (limit < 1 || limit > FEED_MAX_LIMIT) throw new ApiException(400, 'VALIDATION_FAILED');
  return limit;
}

export function isPinLimitError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const message = 'message' in error ? String(error.message) : '';
  return message.includes('pin_limit_exceeded');
}
