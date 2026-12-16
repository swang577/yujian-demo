import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { parseEventPayload } from '../../../contracts/events';
import { PG_POOL, RESOLVED_MODULES } from '../../config/tokens';
import type { RegisteredModule } from '../registry';
import { assertDeclaredPublish, assertDeclaredSubscribe } from './declared-events';
import { deliverToConsumer, type DomainEvent, type EventHandler } from './dispatch';

export type QueryClient = Pool | PoolClient;

@Injectable()
export class EventBus {
  private readonly handlers: EventHandler[] = [];

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(RESOLVED_MODULES) private readonly modules: readonly RegisteredModule[],
  ) {}

  subscribe(handler: EventHandler): void {
    assertDeclaredSubscribe(this.modules, handler);
    this.handlers.push(handler);
  }

  async publish(name: string, payload: unknown, client?: QueryClient): Promise<string> {
    assertDeclaredPublish(this.modules, name);
    const parsed = parseEventPayload(name, payload);
    const id = randomUUID();
    const executor = client ?? this.pool;
    await executor.query(
      `INSERT INTO kernel.event_outbox (id, event_name, payload, status) VALUES ($1, $2, $3::jsonb, 'pending')`,
      [id, name, JSON.stringify(parsed)],
    );
    return id;
  }

  async deliver(event: DomainEvent): Promise<void> {
    const groups = new Map<string, EventHandler[]>();
    for (const handler of this.handlers) {
      if (handler.event !== event.name) continue;
      const group = groups.get(handler.moduleId) ?? [];
      group.push(handler);
      groups.set(handler.moduleId, group);
    }
    for (const [moduleId, handlers] of groups) {
      const client = await this.pool.connect();
      try {
        // One transaction per consumer module: processed_events and handler writes commit or roll back together.
        await client.query('BEGIN');
        await deliverToConsumer(event, moduleId, handlers, client);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        if (!isProcessedEventConflict(error)) throw error;
      } finally {
        client.release();
      }
    }
  }
}

function isProcessedEventConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const typed = error as { code?: string; constraint?: string };
  return typed.code === '23505' && typed.constraint === 'processed_events_pkey';
}
