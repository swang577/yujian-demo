import type { Pool, PoolClient } from 'pg';
import { withTransaction } from '../../core/kernel/db/tx';

type EventsRole = 'mod_events_rls' | 'mod_events_public_rls';

/** Back to the service connection's own role inside the current transaction. */
export async function asService(client: PoolClient): Promise<void> {
  await client.query('RESET SESSION AUTHORIZATION');
  await client.query('RESET ROLE');
}

async function assumeRole(client: PoolClient, role: EventsRole): Promise<void> {
  await asService(client);
  const who = await client.query<{ rolsuper: boolean }>('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
  if (who.rows[0]?.rolsuper) {
    await client.query(`SET LOCAL SESSION AUTHORIZATION ${role}`);
  } else {
    await client.query(`SET LOCAL ROLE ${role}`);
  }
}

/** Scopes the rest of the transaction to one club. The tenant id must come from a loaded row or the staff context. */
export async function asTenant(client: PoolClient, tenantId: string): Promise<void> {
  await assumeRole(client, 'mod_events_rls');
  await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
}

export async function asPublic(client: PoolClient): Promise<void> {
  await assumeRole(client, 'mod_events_public_rls');
}

export async function withEventsTransaction<T>(pool: Pool, tenantId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(pool, async (client) => {
    await asTenant(client, tenantId);
    return fn(client);
  });
}

export async function withPublicEventsTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(pool, async (client) => {
    await asPublic(client);
    return fn(client);
  });
}
