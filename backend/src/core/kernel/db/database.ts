import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { Env } from '../../config/env';
import { ENV, KERNEL_DB, PG_POOL } from '../../config/tokens';
import { kernelTables } from './schema';

export type KernelDatabase = NodePgDatabase<typeof kernelTables>;

@Injectable()
export class DatabaseLifecycle implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

export const databaseProviders = [
  {
    provide: PG_POOL,
    inject: [ENV],
    useFactory: (env: Env) => new Pool({ connectionString: env.DATABASE_URL }),
  },
  {
    provide: KERNEL_DB,
    inject: [PG_POOL],
    useFactory: (pool: Pool): KernelDatabase => drizzle(pool, { schema: kernelTables }),
  },
  DatabaseLifecycle,
];
