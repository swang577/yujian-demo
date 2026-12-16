import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../config/tokens';
import { AuditLogService } from '../audit/audit-log.service';
import { EventBus } from '../events/event-bus';
import { ApiException } from '../http/api.exception';

export const FEATURE_FLAG_CACHE_MS = 30_000;

interface FlagRow {
  key: string;
  enabled: boolean;
  description: string;
  updated_by: string;
  updated_at: Date;
}

@Injectable()
export class FeatureFlagsService {
  private readonly cache = new Map<string, { enabled: boolean; at: number }>();

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
  ) {}

  async list(): Promise<{ key: string; enabled: boolean; description: string; updatedAt: string }[]> {
    const rows = await this.pool.query<FlagRow>('SELECT key, enabled, description, updated_by, updated_at FROM kernel.feature_flags ORDER BY key');
    return rows.rows.map(present);
  }

  async isEnabled(key: string, now = Date.now()): Promise<boolean> {
    const hit = this.cache.get(key);
    if (hit && now - hit.at < FEATURE_FLAG_CACHE_MS) return hit.enabled;
    const row = await this.read(key);
    this.cache.set(key, { enabled: row.enabled, at: now });
    return row.enabled;
  }

  async setEnabled(
    key: string,
    enabled: boolean,
    updatedBy: string,
    counsel?: { reference?: string; notes?: string },
  ): Promise<{ key: string; enabled: boolean; updatedAt: string }> {
    const reference = counsel?.reference?.trim() ?? '';
    if (key === 'payments.live' && enabled && reference.length === 0) {
      throw new ApiException(400, 'COUNSEL_REFERENCE_REQUIRED');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query<FlagRow>('SELECT key, enabled, description, updated_by, updated_at FROM kernel.feature_flags WHERE key = $1 FOR UPDATE', [key]);
      if (existing.rowCount === 0) throw new ApiException(404, 'MODULE_NOT_FOUND');
      if (key === 'payments.live' && enabled) {
        await client.query(
          `INSERT INTO core_admin.counsel_opinion_record (id, reference, recorded_by_admin_id, notes)
           VALUES ($1, $2, $3, $4)`,
          [randomUUID(), reference, updatedBy, counsel?.notes?.trim() || null],
        );
      }
      const updated = await client.query<FlagRow>(
        `UPDATE kernel.feature_flags SET enabled = $2, updated_by = $3, updated_at = now() WHERE key = $1
         RETURNING key, enabled, description, updated_by, updated_at`,
        [key, enabled, updatedBy],
      );
      const row = updated.rows[0];
      if (!row) throw new ApiException(404, 'MODULE_NOT_FOUND');
      const occurredAt = new Date().toISOString();
      await this.events.publish(
        'kernel.feature_flag_changed',
        { key, enabled, updatedBy, occurredAt },
        client,
      );
      await this.events.publish(
        'admin.feature_flag_changed',
        { key, enabled, updatedBy, occurredAt },
        client,
      );
      await this.audit.append(
        {
          actorType: 'admin',
          actorId: updatedBy,
          action: 'admin.feature_flag_changed',
          targetType: 'feature_flag',
          targetId: key,
          metadata: { enabled, ...(reference ? { counselOpinionReference: reference } : {}) },
          client,
        },
      );
      await this.audit.append(
        {
          actorType: 'admin',
          actorId: updatedBy,
          action: 'kernel.feature_flag_changed',
          targetType: 'feature_flag',
          targetId: key,
          metadata: { enabled, ...(reference ? { counselOpinionReference: reference } : {}) },
          client,
        },
      );
      await client.query('COMMIT');
      this.cache.set(key, { enabled, at: Date.now() });
      return { key: row.key, enabled: row.enabled, updatedAt: new Date(row.updated_at).toISOString() };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async read(key: string): Promise<FlagRow> {
    const rows = await this.pool.query<FlagRow>('SELECT key, enabled, description, updated_by, updated_at FROM kernel.feature_flags WHERE key = $1', [key]);
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'MODULE_NOT_FOUND');
    return row;
  }
}

function present(row: FlagRow): { key: string; enabled: boolean; description: string; updatedAt: string } {
  return {
    key: row.key,
    enabled: row.enabled,
    description: row.description,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}
