import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL, RESOLVED_MODULES } from '../../config/tokens';
import { AuditLogService } from '../audit/audit-log.service';
import { EventBus } from '../events/event-bus';
import type { RegisteredModule } from '../registry';

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

@Injectable()
export class ModuleSnapshotService implements OnApplicationBootstrap {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(RESOLVED_MODULES) private readonly modules: readonly RegisteredModule[],
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.mirrorRegistry();
    await this.sync(this.modules.map((mod) => mod.manifest.id));
  }

  async sync(ids: readonly string[]): Promise<{ published: boolean }> {
    const next = [...new Set(ids)].sort();
    const current = await this.pool.query<{ last_set: string[] }>('SELECT last_set FROM kernel.enabled_modules_snapshot WHERE id = 1');
    const last = current.rows[0]?.last_set ?? [];
    const sortedLast = [...last].sort();
    if (current.rows.length > 0 && sameSet(sortedLast, next)) return { published: false };
    const added = next.filter((id) => !sortedLast.includes(id));
    const removed = sortedLast.filter((id) => !next.includes(id));
    const occurredAt = new Date().toISOString();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO kernel.enabled_modules_snapshot (id, last_set, updated_at) VALUES (1, $1, now())
         ON CONFLICT (id) DO UPDATE SET last_set = EXCLUDED.last_set, updated_at = now()`,
        [next],
      );
      await this.events.publish(
        'kernel.module_registry_updated',
        { enabledModuleIds: next, added, removed, occurredAt },
        client,
      );
      await this.audit.append({
        actorType: 'system',
        actorId: 'kernel',
        action: 'kernel.module_registry_updated',
        targetType: 'module_registry',
        targetId: 'enabled_modules',
        metadata: { added, removed },
        client,
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return { published: true };
  }

  private async mirrorRegistry(): Promise<void> {
    for (const mod of this.modules) {
      await this.pool.query(
        `INSERT INTO kernel.module_registry (id, version, requires, publishes, subscribes, provides, enabled)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6::jsonb, true)
         ON CONFLICT (id) DO UPDATE SET
           version = EXCLUDED.version,
           requires = EXCLUDED.requires,
           publishes = EXCLUDED.publishes,
           subscribes = EXCLUDED.subscribes,
           provides = EXCLUDED.provides,
           enabled = true,
           registered_at = now()`,
        [
          mod.manifest.id,
          mod.manifest.version,
          JSON.stringify(mod.manifest.requires),
          mod.manifest.publishes,
          mod.manifest.subscribes,
          JSON.stringify(mod.manifest.provides),
        ],
      );
    }
  }
}
