import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Pool } from 'pg';
import { PG_POOL } from '../config/tokens';
import { IS_PUBLIC, type AuthenticatedUser } from '../kernel/auth/decorators';
import { ApiException } from '../kernel/http/api.exception';

@Injectable()
export class AccountDeletionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user || user.realm === 'admin') return true;
    if (request.path === '/v1/auth/account/deletion/cancel') return true;
    const rows = await this.pool.query<{ deletion_scheduled_at: Date | null; anonymized_at: Date | null }>(
      'SELECT deletion_scheduled_at, anonymized_at FROM core_identity.users WHERE id = $1',
      [user.id],
    );
    const row = rows.rows[0];
    if (!row || row.anonymized_at) throw new ApiException(401, 'UNAUTHORIZED');
    if (row.deletion_scheduled_at && row.deletion_scheduled_at.getTime() <= Date.now()) {
      throw new ApiException(403, 'ACCOUNT_PENDING_DELETION');
    }
    return true;
  }
}
