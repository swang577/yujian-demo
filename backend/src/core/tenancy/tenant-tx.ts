import type { Pool, PoolClient } from 'pg';
import { withTransaction } from '../kernel/db/tx';

export async function withTenantTransaction<T>(
  pool: Pool,
  tenantId: string,
  tenantRole: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  return withTransaction(pool, async (client) => {
    const who = await client.query<{ rolsuper: boolean }>('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
    if (who.rows[0]?.rolsuper) {
      await client.query('SET LOCAL SESSION AUTHORIZATION core_tenancy_rls');
    } else {
      await client.query('SET LOCAL ROLE core_tenancy_rls');
    }
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    await client.query(`SELECT set_config('app.tenant_role', $1, true)`, [tenantRole]);
    return fn(client);
  });
}
