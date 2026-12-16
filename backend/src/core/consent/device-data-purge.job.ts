import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import type { Pool } from 'pg';
import type { Env } from '../config/env';
import { ENV, PG_POOL } from '../config/tokens';
import { bullConnection } from '../kernel/redis';
import { keepScheduled } from '../kernel/jobs/keep-scheduled';

const QUEUE = 'consent-device-purge';

export async function purgeDueDeviceData(pool: Pool, now = new Date()): Promise<number> {
  const result = await pool.query('DELETE FROM core_consent.device_data_purges WHERE purge_due_at <= $1', [now]);
  return result.rowCount ?? 0;
}

@Injectable()
export class DeviceDataPurgeJob implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(DeviceDataPurgeJob.name);
  private queue: Queue | undefined;
  private worker: Worker | undefined;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const connection = bullConnection(this.env.REDIS_URL);
    this.queue = new Queue(QUEUE, { connection });
    this.queue.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    await keepScheduled(this.queue, 'consent-device-purge-daily', { pattern: '30 3 * * *' }, { name: 'run', data: {} });
    this.worker = new Worker(
      QUEUE,
      async () => {
        await purgeDueDeviceData(this.pool);
      },
      { connection },
    );
    this.worker.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }
}
