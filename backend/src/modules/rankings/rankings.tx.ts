import type { PoolClient } from 'pg';

type RankingsRole = 'mod_rankings_rls' | 'mod_rankings_engine_rls';

export async function asService(client: PoolClient): Promise<void> {
  await client.query('RESET SESSION AUTHORIZATION');
  await client.query('RESET ROLE');
}

async function assumeRole(client: PoolClient, role: RankingsRole): Promise<void> {
  await asService(client);
  const who = await client.query<{ rolsuper: boolean }>('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
  if (who.rows[0]?.rolsuper) await client.query(`SET LOCAL SESSION AUTHORIZATION ${role}`);
  else await client.query(`SET LOCAL ROLE ${role}`);
}

/** Scopes match reads and writes to one club. The tenant id comes from a loaded row or the staff context. */
export async function asTenant(client: PoolClient, tenantId: string): Promise<void> {
  await assumeRole(client, 'mod_rankings_rls');
  await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
}

/** Only record, correct, void and replay use this: it reads every club's matches and owns the ratings. */
export async function asEngine(client: PoolClient): Promise<void> {
  await assumeRole(client, 'mod_rankings_engine_rls');
}
