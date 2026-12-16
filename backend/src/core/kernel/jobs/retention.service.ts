import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type { Pool } from 'pg';
import type { Env } from '../../config/env';
import { ENV, PG_POOL } from '../../config/tokens';
import { bullConnection } from '../redis';
import { keepScheduled } from './keep-scheduled';

const QUEUE = 'kernel-retention';
const OUTBOX_MS = 7 * 24 * 60 * 60 * 1000;
const PROCESSED_MS = 30 * 24 * 60 * 60 * 1000;

export async function purgeRetention(pool: Pool, now = new Date()): Promise<{ outbox: number; processed: number }> {
  const outboxCutoff = new Date(now.getTime() - OUTBOX_MS);
  const processedCutoff = new Date(now.getTime() - PROCESSED_MS);
  const outbox = await pool.query(
    `DELETE FROM kernel.event_outbox WHERE status = 'published' AND published_at IS NOT NULL AND published_at < $1`,
    [outboxCutoff],
  );
  const processed = await pool.query('DELETE FROM kernel.processed_events WHERE processed_at < $1', [processedCutoff]);
  return { outbox: outbox.rowCount ?? 0, processed: processed.rowCount ?? 0 };
}

@Injectable()
export class RetentionService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RetentionService.name);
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
    await keepScheduled(this.queue, 'kernel-retention-daily', { pattern: '0 3 * * *' }, { name: 'purge', data: {} });
    this.worker = new Worker(
      QUEUE,
      async () => {
        await purgeRetention(this.pool);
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
