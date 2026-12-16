import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { withTransaction } from '../../core/kernel/db/tx';
import { ApiException } from '../../core/kernel/http/api.exception';
import { canonicalJson } from '../../core/kernel/openapi';
import { asService } from './events.tx';

/**
 * Runs a write once per (caller, key). The key row, the work and the stored response commit together, so a concurrent
 * repeat waits on the unique index and then reads the first response, and a failed request leaves nothing behind.
 */
export async function idempotent<T>(
  pool: Pool,
  userId: string,
  key: string | string[] | undefined,
  request: { operation: string; input: unknown },
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (typeof key !== 'string' || key.trim().length === 0 || key.length > 128) {
    throw new ApiException(400, 'IDEMPOTENCY_KEY_REQUIRED');
  }
  const hash = createHash('sha256').update(canonicalJson(request)).digest('hex');
  return withTransaction(pool, async (client) => {
    const claimed = await client.query(
      `INSERT INTO mod_events.idempotency (scope, key, request_hash) VALUES ($1, $2, $3) ON CONFLICT (scope, key) DO NOTHING`,
      [userId, key, hash],
    );
    if (claimed.rowCount === 0) {
      const first = await client.query<{ request_hash: string; response: T }>(
        `SELECT request_hash, response FROM mod_events.idempotency WHERE scope = $1 AND key = $2`,
        [userId, key],
      );
      const stored = first.rows[0];
      if (!stored || stored.request_hash !== hash) throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
      return stored.response;
    }
    const response = await work(client);
    await asService(client);
    await client.query(`UPDATE mod_events.idempotency SET response = $3::jsonb WHERE scope = $1 AND key = $2`, [
      userId,
      key,
      JSON.stringify(response),
    ]);
    return response;
  });
}
