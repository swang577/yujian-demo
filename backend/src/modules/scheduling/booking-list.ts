import { decodeCursor, encodeCursor } from '../../core/commerce/commerce.policy';
import { ApiException } from '../../core/kernel/http/api.exception';

export const LIST_SCOPES = ['upcoming', 'past'] as const;

export interface ListQuery {
  scope?: string;
  cursor?: string;
  limit?: string;
}

export interface ListPage {
  upcoming: boolean;
  limit: number;
  cursor: { at: string; id: string } | null;
}

/** A member's own dated items: what is still to come (soonest first), or what is over (latest first). */
export function parseListQuery(query: ListQuery): ListPage {
  const scope = query.scope || 'upcoming';
  if (!(LIST_SCOPES as readonly string[]).includes(scope)) throw new ApiException(400, 'VALIDATION_FAILED');
  const limit = query.limit === undefined || query.limit === '' ? 20 : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ApiException(400, 'VALIDATION_FAILED');
  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  if (query.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');
  return { upcoming: scope === 'upcoming', limit, cursor };
}

/** `rows` holds one more than the page when there is a next page. */
export function pageOf<Row extends { id: string }>(rows: Row[], limit: number, at: (row: Row) => Date): { page: Row[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { page, nextCursor: rows.length > limit && last ? encodeCursor(at(last), last.id) : null };
}
