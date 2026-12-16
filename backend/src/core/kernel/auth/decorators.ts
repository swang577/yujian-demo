import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AccessClaims } from './jwt';

export const IS_PUBLIC = 'ayd:public';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const IS_OPTIONAL_AUTH = 'ayd:optional-auth';
export const OptionalAuth = () => SetMetadata(IS_OPTIONAL_AUTH, true);

export const ALLOW_PENDING_CONSENT = 'ayd:allow-pending-consent';
export const AllowPendingConsent = () => SetMetadata(ALLOW_PENDING_CONSENT, true);

export const ROLES_KEY = 'ayd:roles';
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);

export interface AuthenticatedUser {
  id: string;
  sessionId: string;
  roles: string[];
  realm?: 'admin' | 'consumer';
  mfaAt?: number;
}

export function claimsToUser(claims: AccessClaims): AuthenticatedUser {
  return {
    id: claims.sub,
    sessionId: claims.sid,
    roles: claims.roles,
    realm: claims.realm === 'admin' ? 'admin' : 'consumer',
    ...(typeof claims.mfaAt === 'number' ? { mfaAt: claims.mfaAt } : {}),
  };
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
  const request = ctx.switchToHttp().getRequest<{ user: AuthenticatedUser }>();
  return request.user;
});
