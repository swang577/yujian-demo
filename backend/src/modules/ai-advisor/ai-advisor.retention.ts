import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type { Pool } from 'pg';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { bullConnection } from '../../core/kernel/redis';
import { keepScheduled } from '../../core/kernel/jobs/keep-scheduled';

const QUEUE = 'ai-advisor-retention';

export async function purgeAdvisorMessages(pool: Pool, now = new Date()): Promise<number> {
  const deleted = await pool.query(
    `DELETE FROM mod_ai_advisor.message WHERE created_at < $1::timestamptz - interval '6 months'`,
    [now],
  );
  return deleted.rowCount ?? 0;
}

@Injectable()
export class AiAdvisorRetention implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AiAdvisorRetention.name);
  private queue: Queue | undefined;
  private worker: Worker | undefined;
  private readonly connection: ConnectionOptions;

  constructor(
    @Inject(ENV) env: Env,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {
    this.connection = bullConnection(env.REDIS_URL);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queue = new Queue(QUEUE, { connection: this.connection });
    this.queue.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    await keepScheduled(this.queue, 'ai-advisor-retention-daily', { pattern: '40 3 * * *' }, { name: 'purge', data: {} });
    this.worker = new Worker(
      QUEUE,
      async () => {
        await purgeAdvisorMessages(this.pool);
      },
      { connection: this.connection },
    );
    this.worker.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    this.worker.on('failed', (job) => {
      this.logger.error(job?.id ?? 'retention');
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }
}
