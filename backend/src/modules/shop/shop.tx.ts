import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { withTransaction } from '../../core/kernel/db/tx';
import { ApiException } from '../../core/kernel/http/api.exception';
import { canonicalJson } from '../../core/kernel/openapi';

type ShopRole = 'mod_shop_buyer_rls' | 'mod_shop_public_rls';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Back to the service connection's own role inside the current transaction. */
export async function asService(client: PoolClient): Promise<void> {
  await client.query('RESET SESSION AUTHORIZATION');
  await client.query('RESET ROLE');
}

async function assumeRole(client: PoolClient, role: ShopRole): Promise<void> {
  await asService(client);
  const who = await client.query<{ rolsuper: boolean }>('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
  if (who.rows[0]?.rolsuper) await client.query(`SET LOCAL SESSION AUTHORIZATION ${role}`);
  else await client.query(`SET LOCAL ROLE ${role}`);
}

/** Row level security limits the rest of the transaction to this buyer's rows. */
export function asBuyer<T>(pool: Pool, userId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(pool, async (client) => {
    await assumeRole(client, 'mod_shop_buyer_rls');
    await client.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    return fn(client);
  });
}

export function asPublic<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(pool, async (client) => {
    await assumeRole(client, 'mod_shop_public_rls');
    return fn(client);
  });
}

export function requireUuid(value: string, code = 'NOT_FOUND'): string {
  if (!UUID_RE.test(value)) throw new ApiException(404, code);
  return value;
}

export function requireKey(header: string | string[] | undefined): string {
  const key = typeof header === 'string' ? header.trim() : '';
  if (!UUID_RE.test(key)) throw new ApiException(400, 'IDEMPOTENCY_KEY_REQUIRED');
  return key;
}

export function requestHash(request: unknown): string {
  return createHash('sha256').update(canonicalJson(request)).digest('hex');
}

/** The stored response of an earlier request with this key; a different request under the same key is refused. */
export async function priorResponse<T>(db: Pool | PoolClient, scope: string, key: string, hash: string): Promise<T | null> {
  const found = await db.query<{ request_hash: string; response: T }>(
    `SELECT request_hash, response FROM mod_shop.idempotency WHERE scope = $1 AND key = $2`,
    [scope, key],
  );
  const stored = found.rows[0];
  if (!stored) return null;
  if (stored.request_hash !== hash) throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
  return stored.response;
}

/** Runs a write once per (scope, key): the key, the work and the response commit together. */
export function idempotent<T>(
  pool: Pool,
  scope: string,
  header: string | string[] | undefined,
  request: unknown,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const key = requireKey(header);
  const hash = requestHash(request);
  return withTransaction(pool, async (client) => {
    const claimed = await client.query(
      `INSERT INTO mod_shop.idempotency (scope, key, request_hash) VALUES ($1, $2, $3) ON CONFLICT (scope, key) DO NOTHING`,
      [scope, key, hash],
    );
    if (claimed.rowCount === 0) return (await priorResponse<T>(client, scope, key, hash)) as T;
    const response = await work(client);
    await client.query(`UPDATE mod_shop.idempotency SET response = $3::jsonb WHERE scope = $1 AND key = $2`, [
      scope,
      key,
      JSON.stringify(response),
    ]);
    return response;
  });
}
