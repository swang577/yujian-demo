import { loadEnv } from './core/config/env';
import { migrateDatabase } from './core/kernel/db/migrate';

async function main(): Promise<void> {
  await migrateDatabase(loadEnv());
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : 'Migration failed';
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
