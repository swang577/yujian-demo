import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../../config/env';
import { ENV, PG_POOL } from '../../config/tokens';
import { ApiException } from '../http/api.exception';
import { currentIp, currentRequestId } from '../http/request-context';
import { auditIpHash } from '../security/hash';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AuditAppend {
  actorType: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown>;
  client?: Pool | PoolClient;
}

@Injectable()
export class AuditLogService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async append(input: AuditAppend): Promise<void> {
    const requestId = currentRequestId();
    const storedRequestId = UUID_RE.test(requestId) ? requestId : randomUUID();
    const executor = input.client ?? this.pool;
    await executor.query(
      `INSERT INTO kernel.audit_log
        (actor_type, actor_id, action, target_type, target_id, ip_hash, request_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [
        input.actorType,
        input.actorId,
        input.action,
        input.targetType,
        input.targetId,
        auditIpHash(currentIp(), this.env.IP_HASH_SALT),
        storedRequestId,
        JSON.stringify(input.metadata ?? {}),
      ],
    );
  }

  denyMutation(): never {
    throw new ApiException(403, 'AUDIT_IMMUTABLE');
  }
}
