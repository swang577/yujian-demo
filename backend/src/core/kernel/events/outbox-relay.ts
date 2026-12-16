import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, Inject } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import type { Env } from '../../config/env';
import { ENV, KERNEL_DB } from '../../config/tokens';
import type { KernelDatabase } from '../db/database';
import { eventOutbox } from '../db/schema';
import { bullConnection } from '../redis';
import { EventBus } from './event-bus';

export const DOMAIN_EVENT_QUEUE = 'domain-events';
const RELAY_INTERVAL_MS = 250;
/** After the queue's own quick attempts: minutes until the event is put back, by how often that has happened. */
const RETRY_MINUTES = [1, 5, 15, 60];
/** About 18 hours of trying. After that the event stays `failed` for a person. */
export const OUTBOX_MAX_RETRIES = 20;
/** A pending row older than this whose job already ended lost its bookkeeping to a restart or an outage. */
const ORPHAN_AFTER_MS = 60_000;

export interface OutboxJob {
  id: string;
  name: string;
  payload: unknown;
}

export interface OutboxQueue {
  add(
    name: string,
    data: OutboxJob,
    opts: {
      jobId: string;
      removeOnComplete: number;
      attempts: number;
      backoff: { type: 'exponential'; delay: number };
    },
  ): Promise<{ id?: string }>;
}

export function deliveryExhausted(attemptsMade: number, attempts: number | undefined): boolean {
  return attemptsMade >= (attempts && attempts > 0 ? attempts : 1);
}

export async function enqueueOutboxJob(
  queue: OutboxQueue,
  row: { id: string; eventName: string; payload: unknown },
): Promise<void> {
  const job = await queue.add(
    row.eventName,
    { id: row.id, name: row.eventName, payload: row.payload },
    {
      jobId: row.id,
      removeOnComplete: 1000,
      attempts: 5,
      backoff: { type: 'exponential', delay: 200 },
    },
  );
  if (job.id !== row.id) {
    throw new Error(`Outbox enqueue for event ${row.id} did not return that job`);
  }
}

@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxRelay.name);
  private timer: NodeJS.Timeout | undefined;
  private queue: Queue<OutboxJob> | undefined;
  private worker: Worker<OutboxJob> | undefined;
  private readonly connection: ConnectionOptions;
  private ticking = false;

  constructor(
    @Inject(ENV) env: Env,
    @Inject(KERNEL_DB) private readonly db: KernelDatabase,
    @Inject(EventBus) private readonly bus: EventBus,
  ) {
    this.connection = bullConnection(env.REDIS_URL);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queue = new Queue<OutboxJob>(DOMAIN_EVENT_QUEUE, { connection: this.connection });
    this.queue.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    this.worker = new Worker<OutboxJob>(
      DOMAIN_EVENT_QUEUE,
      async (job) => {
        await this.bus.deliver({
          id: job.data.id,
          name: job.data.name,
          payload: job.data.payload,
        });
        await this.markPublished(job.data.id);
      },
      { connection: this.connection },
    );
    this.worker.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    this.worker.on('failed', (job) => {
      if (!job) return;
      if (!deliveryExhausted(job.attemptsMade, job.opts.attempts)) return;
      const eventId = job.data.id;
      void this.recordFailure(eventId).then(
        () => {
          this.logger.error(eventId);
        },
        () => {
          this.logger.error(eventId);
        },
      );
    });
    this.timer = setInterval(() => {
      void this.tick().catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'outbox relay tick failed';
        this.logger.error(message);
      });
    }, RELAY_INTERVAL_MS);
    this.timer.unref();
  }

  async tick(now = new Date()): Promise<void> {
    // With Redis unreachable `add` waits for it to come back: one waiting pass is enough.
    if (!this.queue || this.ticking) return;
    this.ticking = true;
    try {
      const revived = await this.db
        .update(eventOutbox)
        .set({ status: 'pending', retryAt: null })
        .where(and(eq(eventOutbox.status, 'failed'), lte(eventOutbox.retryAt, now)))
        .returning({ id: eventOutbox.id });
      // The spent job still holds the id; `add` would be ignored while it does.
      for (const row of revived) await this.queue.remove(row.id);
      // Outbox rows stay `pending` until the worker finishes delivery; the relay may re-enqueue them after crashes or handler failures.
      const rows = await this.db
        .select()
        .from(eventOutbox)
        .where(eq(eventOutbox.status, 'pending'))
        .orderBy(asc(eventOutbox.occurredAt))
        .limit(100);
      for (const row of rows) {
        if (now.getTime() - row.occurredAt.getTime() > ORPHAN_AFTER_MS) {
          const state = await this.queue.getJobState(row.id);
          if (state === 'failed' || state === 'completed') await this.queue.remove(row.id);
        }
        await enqueueOutboxJob(this.queue, {
          id: row.id,
          eventName: row.eventName,
          payload: row.payload,
        });
      }
    } finally {
      this.ticking = false;
    }
  }

  async pauseWorker(): Promise<void> {
    if (!this.worker) throw new Error('Outbox worker is not running');
    await this.worker.pause();
  }

  resumeWorker(): void {
    if (!this.worker) throw new Error('Outbox worker is not running');
    this.worker.resume();
  }

  async recordFailure(eventId: string): Promise<void> {
    const delay = sql`(ARRAY[${sql.raw(RETRY_MINUTES.join(','))}])[LEAST(${eventOutbox.retries} + 1, ${sql.raw(String(RETRY_MINUTES.length))})]`;
    const rows = await this.db
      .update(eventOutbox)
      .set({
        status: 'failed',
        retries: sql`${eventOutbox.retries} + 1`,
        retryAt: sql`CASE WHEN ${eventOutbox.retries} < ${OUTBOX_MAX_RETRIES} THEN now() + make_interval(mins => ${delay}) END`,
      })
      .where(and(eq(eventOutbox.id, eventId), eq(eventOutbox.status, 'pending')))
      .returning({ retries: eventOutbox.retries, name: eventOutbox.eventName });
    const row = rows[0];
    if (row && (row.retries === 3 || row.retries > OUTBOX_MAX_RETRIES)) {
      this.logger.error(`ALERT outbox_delivery_failing eventId=${eventId} event=${row.name} retries=${row.retries}`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.worker?.close();
    await this.queue?.close();
  }

  private async markPublished(eventId: string): Promise<void> {
    await this.db
      .update(eventOutbox)
      .set({ status: 'published', publishedAt: new Date() })
      .where(and(eq(eventOutbox.id, eventId), eq(eventOutbox.status, 'pending')));
  }
}
