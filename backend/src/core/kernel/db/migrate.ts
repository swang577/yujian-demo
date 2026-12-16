import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, type PoolClient } from 'pg';
import type { Env } from '../../config/env';
import { moduleDefinitions } from '../module-definitions';
import { resolveEnabledModules } from '../registry';

export async function migrateDatabase(env: Env, root = process.cwd()): Promise<void> {
  const modules = resolveEnabledModules({
    modules: moduleDefinitions,
    enabledModules: env.ENABLED_MODULES,
    appEnv: env.APP_ENV,
  });
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  const client = await pool.connect();
  try {
    for (const mod of modules) {
      const directory = join(root, 'db', 'migrations', mod.manifest.id);
      let filenames: string[] = [];
      try {
        filenames = readdirSync(directory)
          .filter((name) => name.endsWith('.sql'))
          .sort();
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') continue;
        throw error;
      }
      for (const filename of filenames) {
        const applied = await alreadyApplied(client, mod.manifest.id, filename);
        if (applied) continue;
        const sql = readFileSync(join(directory, filename), 'utf8');
        await client.query('BEGIN');
        try {
          await client.query(sql);
          await client.query(
            'INSERT INTO kernel.schema_migrations (module_id, filename) VALUES ($1, $2)',
            [mod.manifest.id, filename],
          );
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      }
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function alreadyApplied(client: PoolClient, moduleId: string, filename: string): Promise<boolean> {
  const exists = await client.query(`SELECT to_regclass('kernel.schema_migrations') AS name`);
  const name = (exists.rows[0] as { name: string | null } | undefined)?.name;
  if (!name) return false;
  const rows = await client.query(
    'SELECT 1 FROM kernel.schema_migrations WHERE module_id = $1 AND filename = $2',
    [moduleId, filename],
  );
  return rows.rowCount !== null && rows.rowCount > 0;
}
