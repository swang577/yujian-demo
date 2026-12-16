import type { PoolClient } from 'pg';

/**
 * Run `fn` under one module's row level security role inside a transaction that is already open, then drop back.
 * Lets one transaction span several modules without any of them writing outside its own tenant policy.
 */
export async function withRlsRole<T>(client: PoolClient, role: string, tenantId: string, fn: () => Promise<T>): Promise<T> {
  if (!/^mod_[a-z_]+_rls$/.test(role)) throw new Error('invalid row level security role');
  const who = await client.query<{ rolsuper: boolean }>('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
  const superuser = who.rows[0]?.rolsuper === true;
  await client.query(superuser ? `SET LOCAL SESSION AUTHORIZATION ${role}` : `SET LOCAL ROLE ${role}`);
  await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
  const result = await fn();
  // Only reached on success: a failed statement aborts the transaction and the rollback restores the role.
  await client.query(superuser ? 'RESET SESSION AUTHORIZATION' : 'RESET ROLE');
  return result;
}
