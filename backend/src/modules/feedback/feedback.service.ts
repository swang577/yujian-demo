import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { STATUSES } from './feedback.dto';

const PAGE = 50;

interface Row {
  id: string;
  user_id: string | null;
  category: string;
  message: string;
  app_version: string | null;
  platform: string | null;
  status: string;
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = 'id, user_id, category, message, app_version, platform, status, created_at, updated_at';

@Injectable()
export class FeedbackService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.extensions.registerDataExport({
      moduleId: 'feedback',
      exportForUser: async (userId) => ({
        feedback: (
          await this.pool.query<Row>(`SELECT ${COLUMNS} FROM mod_feedback.feedback WHERE user_id = $1 ORDER BY created_at`, [userId])
        ).rows.map(present),
      }),
    });
    this.extensions.registerAccountClosure({
      onAccountClosing: async (client, account) => {
        await client.query(`UPDATE mod_feedback.feedback SET user_id = NULL WHERE user_id = $1`, [account.userId]);
      },
    });
  }

  async submit(
    userId: string,
    input: { category: string; message: string; appVersion?: string; platform?: string },
  ): Promise<Record<string, unknown>> {
    await this.limits.hit(`feedback:hour:${userId}`, 5, 60 * 60 * 1000, 'RATE_LIMITED');
    await this.limits.hit(`feedback:day:${userId}`, 20, 24 * 60 * 60 * 1000, 'RATE_LIMITED');
    const rows = await this.pool.query<Row>(
      `INSERT INTO mod_feedback.feedback (id, user_id, category, message, app_version, platform)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNS}`,
      [randomUUID(), userId, input.category, input.message, input.appVersion ?? null, input.platform ?? null],
    );
    const row = rows.rows[0]!;
    return { id: row.id, status: row.status, createdAt: row.created_at.toISOString() };
  }

  async list(status: string | undefined, offsetText: string | undefined): Promise<Record<string, unknown>> {
    const offset = offsetText ? Number(offsetText) : 0;
    if (status && !(STATUSES as readonly string[]).includes(status)) throw new ApiException(400, 'VALIDATION_FAILED');
    if (!Number.isInteger(offset) || offset < 0 || offset > 100_000) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await this.pool.query<Row>(
      `SELECT ${COLUMNS} FROM mod_feedback.feedback WHERE ($1::text IS NULL OR status = $1)
       ORDER BY created_at DESC, id LIMIT ${PAGE + 1} OFFSET $2`,
      [status || null, offset],
    );
    return { items: rows.rows.slice(0, PAGE).map(present), nextOffset: rows.rows.length > PAGE ? offset + PAGE : null };
  }

  async setStatus(adminId: string, id: string, status: string): Promise<Record<string, unknown>> {
    if (!z.uuid().safeParse(id).success) throw new ApiException(404, 'NOT_FOUND');
    const rows = await this.pool.query<Row>(
      `UPDATE mod_feedback.feedback SET status = $2, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, status],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    await this.audit.append({
      actorType: 'admin',
      actorId: adminId,
      action: 'feedback.status_changed',
      targetType: 'feedback',
      targetId: id,
      metadata: { status },
    });
    return present(row);
  }
}

function present(row: Row): Record<string, unknown> {
  return {
    id: row.id,
    userId: row.user_id,
    category: row.category,
    message: row.message,
    appVersion: row.app_version,
    platform: row.platform,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}
