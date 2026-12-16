import type { Pool, PoolClient } from 'pg';
import { withRlsRole } from '../../core/kernel/db/rls';
import { withTransaction } from '../../core/kernel/db/tx';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RLS_ROLE } from './stringing.policy';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A venue's own work: row level security keeps it to that merchant's rows. */
export function asVenue<T>(pool: Pool, tenantId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(pool, (client) => withRlsRole(client, RLS_ROLE, tenantId, () => fn(client)));
}

export function requireUuid(value: string, code = 'NOT_FOUND'): string {
  if (!UUID_RE.test(value)) throw new ApiException(404, code);
  return value;
}

export function requireKey(header: string | string[] | undefined): string {
  const key = typeof header === 'string' ? header.trim().toLowerCase() : '';
  if (!UUID_RE.test(key)) throw new ApiException(400, 'IDEMPOTENCY_KEY_REQUIRED');
  return key;
}

export async function locationNames(db: Pool | PoolClient, ids: readonly string[]): Promise<Map<string, string>> {
  const rows = await db.query<{ id: string; name: string }>(`SELECT id, name FROM core_tenancy.location WHERE id = ANY($1::uuid[])`, [
    [...new Set(ids)],
  ]);
  return new Map(rows.rows.map((row) => [row.id, row.name]));
}
