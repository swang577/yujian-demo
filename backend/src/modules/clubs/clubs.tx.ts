import type { Pool, PoolClient } from 'pg';
import { withTransaction } from '../../core/kernel/db/tx';

type ClubsRole = 'mod_clubs_rls' | 'mod_clubs_public_rls';

async function assumeRole(client: PoolClient, role: ClubsRole): Promise<void> {
  const who = await client.query<{ rolsuper: boolean }>('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
  if (who.rows[0]?.rolsuper) {
    await client.query(`SET LOCAL SESSION AUTHORIZATION ${role}`);
  } else {
    await client.query(`SET LOCAL ROLE ${role}`);
  }
}

/** Staff reads and writes. The tenant id must come from the authorised staff context. */
export async function withClubsTransaction<T>(pool: Pool, tenantId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(pool, async (client) => {
    await assumeRole(client, 'mod_clubs_rls');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    return fn(client);
  });
}

/** Anonymous reads. The role can only SELECT published rows. */
export async function withPublicClubsTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(pool, async (client) => {
    await assumeRole(client, 'mod_clubs_public_rls');
    return fn(client);
  });
}
