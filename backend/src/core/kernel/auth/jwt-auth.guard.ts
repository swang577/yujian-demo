import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Pool } from 'pg';
import type { Env } from '../../config/env';
import { ENV, PG_POOL } from '../../config/tokens';
import { ApiException } from '../http/api.exception';
import { IS_OPTIONAL_AUTH, IS_PUBLIC, claimsToUser, type AuthenticatedUser } from './decorators';
import { verifyAccessToken } from './jwt';

const MFA_FRESH_MS = 15 * 60 * 1000;

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ENV) private readonly env: Env,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    const optionalAuth = this.reflector.getAllAndOverride<boolean>(IS_OPTIONAL_AUTH, [context.getHandler(), context.getClass()]);
    if (isPublic && !optionalAuth) return true;
    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const header = request.header('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (!token) {
      if (isPublic || optionalAuth) return true;
      throw new ApiException(401, 'UNAUTHORIZED');
    }
    const claims = verifyAccessToken(token, this.env.JWT_ACCESS_SECRET);
    if (claims.purpose === 'admin_sms_challenge') throw new ApiException(401, 'UNAUTHORIZED');
    const path = requestPath(request);
    const platformAdmin = isPlatformAdminPath(path);
    const gearAdmin = isGearCatalogAdminPath(path);
    const gearSearchAdmin = isGearSearchAdminPath(path);
    const communityAdmin = isCommunityAdminPath(path);
    const reviewsAdmin = isReviewsAdminPath(path);
    const advisorAdmin = isAdvisorAdminPath(path);
    if (claims.realm === 'admin') {
      if (!platformAdmin && !gearAdmin && !gearSearchAdmin && !communityAdmin && !reviewsAdmin && !advisorAdmin) {
        throw new ApiException(403, 'WRONG_AUTH_REALM');
      }
      request.user = await this.adminUser(claims.sub, claims.sid, request.method);
      return true;
    }
    if (platformAdmin) throw new ApiException(403, 'WRONG_AUTH_REALM');
    const user = claimsToUser(claims);
    const session = await this.pool.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM core_identity.device_sessions WHERE id = $1 AND user_id = $2',
      [user.sessionId, user.id],
    );
    const row = session.rows[0];
    if (!row || row.revoked_at) throw new ApiException(401, 'UNAUTHORIZED');
    if (gearAdmin || gearSearchAdmin || communityAdmin || reviewsAdmin || advisorAdmin) throw new ApiException(403, 'FORBIDDEN');
    request.user = user;
    return true;
  }

  private async adminUser(adminId: string, sessionId: string, method: string): Promise<AuthenticatedUser> {
    const session = await this.pool.query<{
      expires_at: Date;
      mfa_verified_at: Date;
      status: string;
      roles: string[] | null;
    }>(
      `SELECT s.expires_at, s.mfa_verified_at, u.status::text AS status,
              COALESCE(array_agg(r.role::text) FILTER (WHERE r.role IS NOT NULL), '{}') AS roles
       FROM core_admin.admin_session s
       JOIN core_admin.admin_user u ON u.id = s.admin_user_id
       LEFT JOIN core_admin.admin_role_assignment r ON r.admin_user_id = u.id
       WHERE s.id = $1 AND s.admin_user_id = $2
       GROUP BY s.expires_at, s.mfa_verified_at, u.status`,
      [sessionId, adminId],
    );
    const row = session.rows[0];
    if (!row || row.expires_at.getTime() <= Date.now()) throw new ApiException(401, 'UNAUTHORIZED');
    if (row.status !== 'active') throw new ApiException(403, 'ACCOUNT_DISABLED');
    const roles = row.roles ?? [];
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
    if (mutating && roles.includes('super_admin') && Date.now() - row.mfa_verified_at.getTime() > MFA_FRESH_MS) {
      throw new ApiException(403, 'MFA_SESSION_STALE');
    }
    return {
      id: adminId,
      sessionId,
      roles,
      realm: 'admin',
      mfaAt: Math.floor(row.mfa_verified_at.getTime() / 1000),
    };
  }
}

function requestPath(request: Request): string {
  const raw = request.originalUrl || request.url || request.path || '';
  const path = raw.split('?')[0] ?? '';
  return path.startsWith('/') ? path : `/${path}`;
}

function isPlatformAdminPath(path: string): boolean {
  return path === '/v1/admin' || path.startsWith('/v1/admin/');
}

function isGearCatalogAdminPath(path: string): boolean {
  return isAdminPrefix(path, '/v1/gear-catalog/admin') || isAdminPrefix(path, '/v1/gear-ratings/admin');
}

function isGearSearchAdminPath(path: string): boolean {
  return isAdminPrefix(path, '/v1/gear-search/admin');
}

function isCommunityAdminPath(path: string): boolean {
  return isAdminPrefix(path, '/v1/community/admin');
}

function isReviewsAdminPath(path: string): boolean {
  return isAdminPrefix(path, '/v1/reviews/admin');
}

function isAdvisorAdminPath(path: string): boolean {
  return isAdminPrefix(path, '/v1/ai-advisor/admin');
}

function isAdminPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}
