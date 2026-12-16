import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import type { Env } from '../config/env';
import { ENV } from '../config/tokens';
import { bullConnection } from '../kernel/redis';
import { IdentityService } from './identity.service';
import { keepScheduled } from '../kernel/jobs/keep-scheduled';

const QUEUE = 'identity-deletion';

@Injectable()
export class AccountDeletionJob implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AccountDeletionJob.name);
  private queue: Queue | undefined;
  private worker: Worker | undefined;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(IdentityService) private readonly identity: IdentityService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.env.APP_ENV === 'test') return;
    const connection = bullConnection(this.env.REDIS_URL);
    this.queue = new Queue(QUEUE, { connection });
    this.queue.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    await keepScheduled(this.queue, 'identity-deletion-daily', { pattern: '15 3 * * *' }, { name: 'run', data: {} });
    this.worker = new Worker(
      QUEUE,
      async () => {
        await this.identity.runDeletionJob();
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
