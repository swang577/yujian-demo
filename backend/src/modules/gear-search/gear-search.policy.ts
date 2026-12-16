import { z } from 'zod';
import { ApiException } from '../../core/kernel/http/api.exception';

export const SEARCH_WINDOW_MS = 60_000;
export const ANON_SEARCH_LIMIT = 60;
export const USER_SEARCH_LIMIT = 120;
export const ADMIN_SEARCH_LIMIT = 300;
export const SEARCH_SIMILARITY_MIN = 0.4;
export const ADMIN_SEARCH_ROLES = ['super_admin', 'ops', 'moderator'] as const;

const SPORT_ID = /^[a-z][a-z0-9_-]{0,39}$/;
const CATEGORY_CODE = /^[A-Za-z0-9_-]{1,40}$/;
const HANDEDNESS = new Set(['left', 'right', 'ambidextrous', 'na']);
const SCORE = /^(?:0|[1-9]\d{0,5})(?:\.\d{1,6})?$/;

export interface SearchCursor {
  score: string;
  epochMs: string;
  id: string;
}

export interface ParsedSearch {
  q: string;
  pinyinQ: string;
  sportId: string | null;
  categoryCode: string | null;
  handedness: string | null;
  minPriceFen: number | null;
  maxPriceFen: number | null;
  cursor: SearchCursor | null;
  limit: number;
}

export interface SearchPrincipal {
  id: string;
  realm?: 'admin' | 'consumer';
  roles: readonly string[];
}

export function reindexAllowed(appEnv: string): boolean {
  return appEnv === 'local' || appEnv === 'sandbox';
}

export function searchQuota(user: SearchPrincipal | undefined, ip: string): { key: string; limit: number } {
  if (!user) return { key: `gear-search:ip:${ip}`, limit: ANON_SEARCH_LIMIT };
  const elevated =
    user.realm === 'admin' && user.roles.some((role) => (ADMIN_SEARCH_ROLES as readonly string[]).includes(role));
  if (elevated) return { key: `gear-search:admin:${user.id}`, limit: ADMIN_SEARCH_LIMIT };
  return { key: `gear-search:user:${user.id}`, limit: USER_SEARCH_LIMIT };
}

export function stripQuery(value: string | undefined): string {
  if (!value) return '';
  let stripped = '';
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 31 || code === 127) continue;
    stripped += char;
  }
  return stripped.trim().slice(0, 100);
}

export function pinyinQuery(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function parseSearchQuery(input: {
  q?: string;
  sportId?: string;
  categoryCode?: string;
  handedness?: string;
  minPriceFen?: string;
  maxPriceFen?: string;
  cursor?: string;
  limit?: string;
}): ParsedSearch {
  const q = stripQuery(input.q);
  const sportId = optionalToken(input.sportId, SPORT_ID);
  const categoryCode = optionalToken(input.categoryCode, CATEGORY_CODE);
  const handedness = optionalHandedness(input.handedness);
  const minPriceFen = parseFen(input.minPriceFen);
  const maxPriceFen = parseFen(input.maxPriceFen);
  if (minPriceFen !== null && maxPriceFen !== null && minPriceFen > maxPriceFen) {
    throw new ApiException(400, 'VALIDATION_FAILED');
  }
  const cursor = input.cursor ? decodeCursor(input.cursor) : null;
  if (input.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');
  return {
    q,
    pinyinQ: pinyinQuery(q),
    sportId,
    categoryCode,
    handedness,
    minPriceFen,
    maxPriceFen,
    cursor,
    limit: parseLimit(input.limit),
  };
}

export function formatScore(value: string | number): string {
  const text = String(value).trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return '0.000000';
  const whole = match[1]?.replace(/^0+(?=\d)/, '') || '0';
  const fraction = (match[2] ?? '').slice(0, 6).padEnd(6, '0');
  return `${whole}.${fraction}`;
}

export function encodeCursor(score: string, epochMs: string, id: string): string {
  return Buffer.from(`${score}\n${epochMs}\n${id}`).toString('base64url');
}

export function highlightName(name: string, query: string): string {
  const safe = escapeHtml(name);
  const tokens = stripQuery(query)
    .split(/\s+/)
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return safe;
  let result = safe;
  let matched = false;
  for (const token of tokens) {
    const pattern = new RegExp(escapeRegExp(escapeHtml(token)), 'gi');
    result = result.replace(pattern, (hit) => {
      matched = true;
      return `<em>${hit}</em>`;
    });
  }
  if (!matched) return `…<em>${safe}</em>…`;
  return `…${result}…`;
}

export const searchResponseSchema = z.object({
  items: z.array(
    z.object({
      productId: z.uuid(),
      nameZh: z.string(),
      brandNameZh: z.string(),
      categoryCode: z.string(),
      priceFen: z.number().int(),
      highlight: z.string(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

export const reindexResponseSchema = z.object({
  indexed: z.number().int().nonnegative(),
});

function optionalToken(value: string | undefined, pattern: RegExp): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return null;
  if (!pattern.test(trimmed)) throw new ApiException(400, 'VALIDATION_FAILED');
  return trimmed;
}

function optionalHandedness(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return null;
  if (!HANDEDNESS.has(trimmed)) throw new ApiException(400, 'VALIDATION_FAILED');
  return trimmed;
}

function parseFen(value: string | undefined): number | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return null;
  if (!/^\d{1,10}$/.test(trimmed)) throw new ApiException(400, 'VALIDATION_FAILED');
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed > 2_000_000_000) throw new ApiException(400, 'VALIDATION_FAILED');
  return parsed;
}

function parseLimit(value: string | undefined): number {
  if (value === undefined || value.trim() === '') return 20;
  if (!/^\d+$/.test(value.trim())) throw new ApiException(400, 'VALIDATION_FAILED');
  const limit = Number(value.trim());
  if (limit < 1 || limit > 50) throw new ApiException(400, 'VALIDATION_FAILED');
  return limit;
}

function decodeCursor(cursor: string): SearchCursor | null {
  try {
    const text = Buffer.from(cursor, 'base64url').toString('utf8');
    const [score, epochMs, id] = text.split('\n');
    if (!score || !epochMs || !id) return null;
    if (!SCORE.test(score) || !/^\d{1,16}$/.test(epochMs) || !z.uuid().safeParse(id).success) return null;
    return { score, epochMs, id };
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
