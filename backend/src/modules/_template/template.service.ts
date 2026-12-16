import { randomUUID } from 'node:crypto';
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import { pings, templateTables } from './template.schema';

@Injectable()
export class TemplateService implements OnModuleInit {
  private readonly db;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {
    this.db = drizzle(this.pool, { schema: templateTables });
  }

  onModuleInit(): void {
    this.extensions.registerHomeTile({
      id: 'template_ping',
      tiles: async () => [{ id: 'template_ping', title: 'Template' }],
    });
    this.events.subscribe({
      id: 'template.handle-ping',
      moduleId: 'template',
      event: 'template.pinged',
      handle: async (_payload, event, client) => {
        await client.query('INSERT INTO mod_template.handled (event_id) VALUES ($1) ON CONFLICT DO NOTHING', [event.id]);
      },
    });
  }

  async ping(): Promise<{ id: string; message: string }> {
    const id = randomUUID();
    const message = 'pong';
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const tx = drizzle(client, { schema: templateTables });
      await tx.insert(pings).values({ id, message });
      await this.events.publish('template.pinged', { noteId: id, message }, client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return { id, message };
  }
}
