import type { Pool, PoolClient } from 'pg';
import { withTransaction } from '../../core/kernel/db/tx';

export async function withMerchantReportsTransaction<T>(
  pool: Pool,
  tenantId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  return withTransaction(pool, async (client) => {
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    return fn(client);
  });
}

export async function assumeMerchantReportsRole(client: PoolClient): Promise<void> {
  const who = await client.query<{ rolsuper: boolean }>('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
  if (who.rows[0]?.rolsuper) {
    await client.query('SET LOCAL SESSION AUTHORIZATION mod_merchant_reports_rls');
  } else {
    await client.query('SET LOCAL ROLE mod_merchant_reports_rls');
  }
}
